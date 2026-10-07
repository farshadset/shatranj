package main

import (
	"fmt"
	"math/rand"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/notnil/chess"
)

const (
	roomIDLength                  = 6
	matchAnyFallbackTimeControlMs = 24 * 60 * 60 * 1000
	matchAnyFallbackIncrementMs   = 0
	maxChatMessages               = 30
	maxChatValueLength            = 64
)

var allowedChatTexts = map[string]bool{
	"ایول":          true,
	"عجب حرکتی بود": true,
	"دمت گرم":       true,
	"نوبت تو":       true,
	"آفرین":         true,
	"حرکت خوبی بود": true,
	"خوبه!":         true,
}

var allowedChatStickers = map[string]bool{
	"👍": true, "🔥": true, "👏": true, "😀": true, "😍": true,
	"✨": true, "🎯": true, "😮": true, "😅": true, "😎": true,
	"🤯": true, "🙏": true, "🙌": true, "💪": true, "😂": true,
	"🤝": true, "♔": true, "♕": true, "♖": true, "♗": true,
	"♘": true, "♙": true, "♚": true, "♛": true, "♜": true,
	"♝": true, "♞": true, "♟": true,
}

type roomEvent struct {
	ID     int64
	Type   string
	RoomID string
	At     int64
	// Snapshot is the room snapshot for regular events; rematch-accepted carries an
	// extended payload with the new room and the offerer session.
	Snapshot any
}

type sessionRecord struct {
	Token    string
	PlayerID string
	Color    *PlayerColor
	Name     string
	ClientID string
}

type roomState struct {
	ID string

	Status     RoomStatus
	Game       *chess.Game
	Notation   chess.AlgebraicNotation
	MoveSAN    []string
	MoveLog    []MoveHistoryEntry
	ChatLog    []ChatMessage
	LastMove   *LastMove
	Winner     *PlayerColor
	DrawReason *string

	Players struct {
		White *RoomPlayer
		Black *RoomPlayer
	}
	SessionsByToken map[string]*sessionRecord

	Subscribers map[int64]chan roomEvent
	SubSeq      int64
	EventSeq    int64

	MatchAnyTimeControl bool
	QuickMatchQueue     bool
	DrawOffer           *DrawOffer
	RematchOffer        *RematchOffer

	TimeControlMs int64
	IncrementMs   int64
	WhiteTimeMs   int64
	BlackTimeMs   int64
	ActiveSince   *int64
	CreatedAt     int64
	UpdatedAt     int64
}

type RoomStore struct {
	mu    sync.RWMutex
	rooms map[string]*roomState
}

func NewRoomStore() *RoomStore {
	rand.Seed(time.Now().UnixNano())
	return &RoomStore{
		rooms: make(map[string]*roomState),
	}
}

func normalizeRoomID(roomID string) string {
	return strings.ToUpper(strings.TrimSpace(roomID))
}

func normalizeTurn(color chess.Color) PlayerColor {
	if color == chess.White {
		return PlayerWhite
	}
	return PlayerBlack
}

func outcomeWinner(outcome chess.Outcome) *PlayerColor {
	switch outcome {
	case chess.WhiteWon:
		w := PlayerWhite
		return &w
	case chess.BlackWon:
		b := PlayerBlack
		return &b
	default:
		return nil
	}
}

func methodToDrawReason(method chess.Method) *string {
	var label string
	switch method {
	case chess.Stalemate:
		label = "Stalemate"
	case chess.ThreefoldRepetition:
		label = "Threefold repetition"
	case chess.FiftyMoveRule:
		label = "Fifty-move rule"
	case chess.InsufficientMaterial:
		label = "Insufficient material"
	default:
		label = "Draw"
	}
	return &label
}

func randomRoomID() string {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	var out strings.Builder
	for i := 0; i < roomIDLength; i++ {
		out.WriteByte(alphabet[rand.Intn(len(alphabet))])
	}
	return out.String()
}

func cloneColor(color *PlayerColor) *PlayerColor {
	if color == nil {
		return nil
	}
	c := *color
	return &c
}

func cloneString(value *string) *string {
	if value == nil {
		return nil
	}
	v := *value
	return &v
}

func cloneLastMove(move *LastMove) *LastMove {
	if move == nil {
		return nil
	}
	cp := *move
	return &cp
}

func clonePlayer(player *RoomPlayer) *RoomPlayer {
	if player == nil {
		return nil
	}
	cp := *player
	return &cp
}

func cloneDrawOffer(offer *DrawOffer) *DrawOffer {
	if offer == nil {
		return nil
	}
	cp := *offer
	return &cp
}

func cloneRematchOffer(offer *RematchOffer) *RematchOffer {
	if offer == nil {
		return nil
	}
	cp := *offer
	return &cp
}

func cloneMoveLog(history []MoveHistoryEntry) []MoveHistoryEntry {
	out := make([]MoveHistoryEntry, len(history))
	copy(out, history)
	return out
}

func cloneChatLog(messages []ChatMessage) []ChatMessage {
	out := make([]ChatMessage, len(messages))
	copy(out, messages)
	return out
}

func (s *RoomStore) cleanupExpiredLocked(now time.Time) {
	maxRooms := runtimeConfig.RoomStoreMaxRooms
	roomTTL := runtimeConfig.RoomStoreTTL
	for roomID, room := range s.rooms {
		if now.Sub(time.UnixMilli(room.UpdatedAt)) > roomTTL && len(room.Subscribers) == 0 {
			delete(s.rooms, roomID)
		}
	}
	if len(s.rooms) <= maxRooms {
		return
	}

	type roomAge struct {
		roomID string
		at     int64
	}
	var ages []roomAge
	for roomID, room := range s.rooms {
		ages = append(ages, roomAge{roomID: roomID, at: room.UpdatedAt})
	}
	sort.Slice(ages, func(i, j int) bool {
		return ages[i].at < ages[j].at
	})
	for _, age := range ages {
		if len(s.rooms) <= maxRooms {
			break
		}
		room := s.rooms[age.roomID]
		if room != nil && len(room.Subscribers) == 0 {
			delete(s.rooms, age.roomID)
		}
	}
}

func (s *RoomStore) getRoomLocked(roomID string) (*roomState, *ChessAPIError) {
	id := normalizeRoomID(roomID)
	room, ok := s.rooms[id]
	if !ok {
		return nil, NotFound("ROOM_NOT_FOUND", "Room not found.")
	}
	return room, nil
}

func buildPGN(history []string) string {
	if len(history) == 0 {
		return ""
	}
	var chunks []string
	moveNo := 1
	for i := 0; i < len(history); i += 2 {
		if i+1 < len(history) {
			chunks = append(chunks, fmt.Sprintf("%d. %s %s", moveNo, history[i], history[i+1]))
		} else {
			chunks = append(chunks, fmt.Sprintf("%d. %s", moveNo, history[i]))
		}
		moveNo++
	}
	return strings.Join(chunks, " ")
}

func spectatorCountLocked(room *roomState) int {
	spectators := 0
	for _, session := range room.SessionsByToken {
		if session.Color == nil {
			spectators++
		}
	}
	return spectators
}

func eventWithSnapshot(event roomEvent, payload any) roomEvent {
	event.Snapshot = payload
	return event
}

func (s *RoomStore) snapshotForLocked(room *roomState) RoomSnapshot {
	spectators := spectatorCountLocked(room)
	return RoomSnapshot{
		RoomID:       room.ID,
		Status:       room.Status,
		FEN:          room.Game.FEN(),
		PGN:          buildPGN(room.MoveSAN),
		Turn:         normalizeTurn(room.Game.Position().Turn()),
		Winner:       cloneColor(room.Winner),
		DrawReason:   cloneString(room.DrawReason),
		LastMove:     cloneLastMove(room.LastMove),
		Moves:        cloneMoveLog(room.MoveLog),
		ChatMessages: cloneChatLog(room.ChatLog),
		Players: RoomPlayers{
			White: clonePlayer(room.Players.White),
			Black: clonePlayer(room.Players.Black),
		},
		SpectatorCount: spectators,
		TimeControlMs:  room.TimeControlMs,
		IncrementMs:    room.IncrementMs,
		WhiteTimeMs:    room.WhiteTimeMs,
		BlackTimeMs:    room.BlackTimeMs,
		ActiveSince:    cloneInt64Pointer(room.ActiveSince),
		CreatedAt:      room.CreatedAt,
		UpdatedAt:      room.UpdatedAt,
		RematchOffer:   cloneRematchOffer(room.RematchOffer),
		DrawOffer:      cloneDrawOffer(room.DrawOffer),
	}
}

func cloneInt64Pointer(value *int64) *int64 {
	if value == nil {
		return nil
	}
	v := *value
	return &v
}

func (s *RoomStore) emitLocked(room *roomState, eventType string) RoomSnapshot {
	snapshot := s.snapshotForLocked(room)
	event := roomEvent{
		ID:       room.EventSeq,
		Type:     eventType,
		RoomID:   room.ID,
		At:       time.Now().UnixMilli(),
		Snapshot: snapshot,
	}
	room.EventSeq++
	for _, ch := range room.Subscribers {
		select {
		case ch <- event:
		default:
		}
	}
	return snapshot
}

func (s *RoomStore) applyTurnClockLocked(room *roomState, now int64) bool {
	if room.Status != StatusActive || room.ActiveSince == nil {
		return false
	}
	elapsed := now - *room.ActiveSince
	if elapsed <= 0 {
		return false
	}
	turn := normalizeTurn(room.Game.Position().Turn())
	if turn == PlayerWhite {
		room.WhiteTimeMs = maxI64(0, room.WhiteTimeMs-elapsed)
		if room.WhiteTimeMs == 0 {
			room.Status = StatusTimeout
			winner := PlayerBlack
			room.Winner = &winner
			room.DrawReason = nil
			room.ActiveSince = nil
			return true
		}
	} else {
		room.BlackTimeMs = maxI64(0, room.BlackTimeMs-elapsed)
		if room.BlackTimeMs == 0 {
			room.Status = StatusTimeout
			winner := PlayerWhite
			room.Winner = &winner
			room.DrawReason = nil
			room.ActiveSince = nil
			return true
		}
	}
	// advance the clock anchor so later ticks only subtract new elapsed time
	room.ActiveSince = &now
	return false
}

func maxI64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}

func squareFromString(value string) (chess.Square, bool) {
	if len(value) != 2 {
		return 0, false
	}
	file := int(value[0] - 'a')
	rank := int(value[1] - '1')
	if file < 0 || file > 7 || rank < 0 || rank > 7 {
		return 0, false
	}
	return chess.Square(file + rank*8), true
}

// pieceCodeAt mirrors the chess.js "wp"/"bq" style piece codes the UI expects.
func pieceCodeAt(position *chess.Position, square string) string {
	sq, ok := squareFromString(square)
	if !ok {
		return ""
	}
	piece := position.Board().Piece(sq)
	if piece == chess.NoPiece {
		return ""
	}
	color := "w"
	if piece.Color() == chess.Black {
		color = "b"
	}
	letter := "?"
	switch piece.Type() {
	case chess.Pawn:
		letter = "p"
	case chess.Knight:
		letter = "n"
	case chess.Bishop:
		letter = "b"
	case chess.Rook:
		letter = "r"
	case chess.Queen:
		letter = "q"
	case chess.King:
		letter = "k"
	}
	return color + letter
}

func (s *RoomStore) CreateRoom(name string, timeControlMs int64, incrementMs int64) (RoomSnapshot, RoomSession, *ChessAPIError) {
	return s.CreateRoomWithOptions(name, timeControlMs, incrementMs, CreateRoomOptions{})
}

// CreateRoomOptions carries the matchmaking flags the browser can send.
type CreateRoomOptions struct {
	MatchAnyTimeControl bool
	QuickMatchQueue     bool
	ClientID            string
}

func (s *RoomStore) CreateRoomWithOptions(name string, timeControlMs int64, incrementMs int64, options CreateRoomOptions) (RoomSnapshot, RoomSession, *ChessAPIError) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.createRoomLocked(name, timeControlMs, incrementMs, options)
}

func (s *RoomStore) createRoomLocked(name string, timeControlMs int64, incrementMs int64, options CreateRoomOptions) (RoomSnapshot, RoomSession, *ChessAPIError) {
	trimmed := strings.TrimSpace(name)
	if len([]rune(trimmed)) < 2 {
		return RoomSnapshot{}, RoomSession{}, BadRequest("INVALID_NAME", "Player name must be at least 2 characters.")
	}

	now := time.Now()
	nowMs := now.UnixMilli()

	var roomID string
	for {
		candidate := randomRoomID()
		if _, exists := s.rooms[candidate]; !exists {
			roomID = candidate
			break
		}
	}

	playerID := uuid.NewString()
	token := uuid.NewString()
	white := &RoomPlayer{
		ID:    playerID,
		Name:  trimmed,
		Color: PlayerWhite,
	}
	room := &roomState{
		ID:                  roomID,
		Status:              StatusWaiting,
		Game:                chess.NewGame(),
		Notation:            chess.AlgebraicNotation{},
		SessionsByToken:     map[string]*sessionRecord{},
		Subscribers:         map[int64]chan roomEvent{},
		EventSeq:            1,
		MatchAnyTimeControl: options.MatchAnyTimeControl,
		QuickMatchQueue:     options.QuickMatchQueue,
		TimeControlMs:       timeControlMs,
		IncrementMs:         incrementMs,
		WhiteTimeMs:         timeControlMs,
		BlackTimeMs:         timeControlMs,
		CreatedAt:           nowMs,
		UpdatedAt:           nowMs,
	}
	room.Players.White = white
	color := PlayerWhite
	room.SessionsByToken[token] = &sessionRecord{
		Token:    token,
		PlayerID: playerID,
		Color:    &color,
		Name:     trimmed,
		ClientID: strings.TrimSpace(options.ClientID),
	}

	s.rooms[roomID] = room
	s.cleanupExpiredLocked(now)

	snapshot := s.emitLocked(room, "room-created")
	session := RoomSession{
		Token:    token,
		PlayerID: playerID,
		Color:    &color,
		Name:     trimmed,
	}
	return snapshot, session, nil
}

func (s *RoomStore) JoinRoom(roomID string, name string) (RoomSnapshot, RoomSession, *ChessAPIError) {
	return s.JoinRoomWithClient(roomID, name, "")
}

func (s *RoomStore) JoinRoomWithClient(roomID string, name string, clientID string) (RoomSnapshot, RoomSession, *ChessAPIError) {
	trimmed := strings.TrimSpace(name)
	if len([]rune(trimmed)) < 2 {
		return RoomSnapshot{}, RoomSession{}, BadRequest("INVALID_NAME", "Player name must be at least 2 characters.")
	}

	nowMs := time.Now().UnixMilli()
	joiningClientID := strings.TrimSpace(clientID)

	s.mu.Lock()
	defer s.mu.Unlock()

	room, apiErr := s.getRoomLocked(roomID)
	if apiErr != nil {
		return RoomSnapshot{}, RoomSession{}, apiErr
	}

	if room.Players.Black != nil {
		return RoomSnapshot{}, RoomSession{}, Conflict("ROOM_FULL", "This game already has two players. Spectators are not allowed.")
	}

	if joiningClientID != "" {
		for _, existing := range room.SessionsByToken {
			if existing.ClientID == joiningClientID {
				return RoomSnapshot{}, RoomSession{}, Conflict("SELF_MATCH_FORBIDDEN", "Cannot join your own waiting room.")
			}
		}
	}

	token := uuid.NewString()
	playerID := uuid.NewString()
	black := PlayerBlack
	color := &black
	room.Players.Black = &RoomPlayer{
		ID:    playerID,
		Name:  trimmed,
		Color: black,
	}
	if room.Status == StatusWaiting {
		room.Status = StatusActive
		room.ActiveSince = &nowMs
	}

	room.SessionsByToken[token] = &sessionRecord{
		Token:    token,
		PlayerID: playerID,
		Color:    color,
		Name:     trimmed,
		ClientID: joiningClientID,
	}
	room.UpdatedAt = nowMs

	snapshot := s.emitLocked(room, "player-joined")
	session := RoomSession{
		Token:    token,
		PlayerID: playerID,
		Color:    cloneColor(color),
		Name:     trimmed,
	}
	return snapshot, session, nil
}

// QuickMatchInput carries the quick match flags sent by the browser.
type QuickMatchInput struct {
	Name                string
	TimeControlMs       int64
	IncrementMs         int64
	MatchAnyTimeControl bool
	ExcludeRoomID       string
	ClientID            string
}

// QuickMatch pairs the player with the oldest waiting quick match room with a
// compatible time control, or creates a new queued room when nobody is waiting.
// Private invite rooms are never part of the queue.
func (s *RoomStore) QuickMatch(input QuickMatchInput) (RoomSnapshot, RoomSession, bool, *ChessAPIError) {
	trimmed := strings.TrimSpace(input.Name)
	if len([]rune(trimmed)) < 2 {
		return RoomSnapshot{}, RoomSession{}, false, BadRequest("INVALID_NAME", "Player name must be at least 2 characters.")
	}
	clientID := strings.TrimSpace(input.ClientID)
	excluded := normalizeRoomID(input.ExcludeRoomID)

	now := time.Now()
	nowMs := now.UnixMilli()

	s.mu.Lock()
	defer s.mu.Unlock()
	s.cleanupExpiredLocked(now)

	var waiting *roomState
	for _, candidate := range s.rooms {
		if candidate.Status != StatusWaiting || candidate.Players.Black != nil || candidate.Players.White == nil {
			continue
		}
		if !candidate.QuickMatchQueue {
			continue
		}
		if excluded != "" && candidate.ID == excluded {
			continue
		}
		if !input.MatchAnyTimeControl && !candidate.MatchAnyTimeControl &&
			(candidate.TimeControlMs != input.TimeControlMs || candidate.IncrementMs != input.IncrementMs) {
			continue
		}
		if clientID != "" {
			sameClient := false
			for _, existing := range candidate.SessionsByToken {
				if existing.ClientID == clientID {
					sameClient = true
					break
				}
			}
			if sameClient {
				continue
			}
		}
		if waiting == nil || candidate.CreatedAt < waiting.CreatedAt {
			waiting = candidate
		}
	}

	if waiting == nil {
		timeControlMs := input.TimeControlMs
		incrementMs := input.IncrementMs
		if input.MatchAnyTimeControl {
			timeControlMs = matchAnyFallbackTimeControlMs
			incrementMs = matchAnyFallbackIncrementMs
		}
		snapshot, session, apiErr := s.createRoomLocked(trimmed, timeControlMs, incrementMs, CreateRoomOptions{
			MatchAnyTimeControl: input.MatchAnyTimeControl,
			QuickMatchQueue:     true,
			ClientID:            clientID,
		})
		if apiErr != nil {
			return RoomSnapshot{}, RoomSession{}, false, apiErr
		}
		return snapshot, session, false, nil
	}

	waitingPlayer := waiting.Players.White
	waitingSession := (*sessionRecord)(nil)
	for _, session := range waiting.SessionsByToken {
		if session.PlayerID == waitingPlayer.ID {
			waitingSession = session
			break
		}
	}
	if waitingSession == nil {
		return RoomSnapshot{}, RoomSession{}, false, Conflict("ROOM_NOT_AVAILABLE", "Room player session is not available.")
	}

	if waiting.MatchAnyTimeControl {
		if input.MatchAnyTimeControl {
			waiting.TimeControlMs = matchAnyFallbackTimeControlMs
			waiting.IncrementMs = matchAnyFallbackIncrementMs
		} else {
			waiting.TimeControlMs = input.TimeControlMs
			waiting.IncrementMs = input.IncrementMs
		}
	}

	token := uuid.NewString()
	playerID := uuid.NewString()
	newPlayerIsWhite := rand.Intn(2) == 0
	color := PlayerBlack
	if newPlayerIsWhite {
		color = PlayerWhite
		waiting.Players.White = &RoomPlayer{ID: playerID, Name: trimmed, Color: PlayerWhite}
		black := PlayerBlack
		waiting.Players.Black = &RoomPlayer{ID: waitingPlayer.ID, Name: waitingPlayer.Name, Color: black}
		waitingSession.Color = &black
	} else {
		white := PlayerWhite
		waiting.Players.White = &RoomPlayer{ID: waitingPlayer.ID, Name: waitingPlayer.Name, Color: white}
		waiting.Players.Black = &RoomPlayer{ID: playerID, Name: trimmed, Color: PlayerBlack}
		waitingSession.Color = &white
	}

	waiting.Status = StatusActive
	waiting.MatchAnyTimeControl = false
	waiting.QuickMatchQueue = false
	waiting.WhiteTimeMs = waiting.TimeControlMs
	waiting.BlackTimeMs = waiting.TimeControlMs
	waiting.ActiveSince = &nowMs

	session := &sessionRecord{
		Token:    token,
		PlayerID: playerID,
		Color:    &color,
		Name:     trimmed,
		ClientID: clientID,
	}
	waiting.SessionsByToken[token] = session
	waiting.UpdatedAt = nowMs

	snapshot := s.emitLocked(waiting, "player-joined")
	return snapshot, RoomSession{
		Token:    token,
		PlayerID: playerID,
		Color:    cloneColor(&color),
		Name:     trimmed,
	}, true, nil
}

func (s *RoomStore) evaluateClockLocked(room *roomState) RoomSnapshot {
	if room.Status != StatusActive {
		return s.snapshotForLocked(room)
	}
	now := time.Now().UnixMilli()
	timedOut := s.applyTurnClockLocked(room, now)
	room.UpdatedAt = now
	if timedOut {
		return s.emitLocked(room, "game-over")
	}
	return s.snapshotForLocked(room)
}

func (s *RoomStore) GetRoomSnapshot(roomID string) (RoomSnapshot, *ChessAPIError) {
	s.mu.Lock()
	defer s.mu.Unlock()
	room, apiErr := s.getRoomLocked(roomID)
	if apiErr != nil {
		return RoomSnapshot{}, apiErr
	}
	s.evaluateClockLocked(room)
	return s.snapshotForLocked(room), nil
}

func (s *RoomStore) MakeMove(roomID, token, from, to, promotion string) (RoomSnapshot, *ChessAPIError) {
	s.mu.Lock()
	defer s.mu.Unlock()

	room, apiErr := s.getRoomLocked(roomID)
	if apiErr != nil {
		return RoomSnapshot{}, apiErr
	}
	session, ok := room.SessionsByToken[token]
	if !ok {
		return RoomSnapshot{}, Unauthorized("INVALID_TOKEN", "Invalid player session token.")
	}
	if session.Color == nil {
		return RoomSnapshot{}, Forbidden("SPECTATOR_FORBIDDEN", "Spectators cannot make moves.")
	}
	if room.Status != StatusActive {
		return RoomSnapshot{}, Conflict("GAME_NOT_ACTIVE", "Game is not active.")
	}

	clockSnapshot := s.evaluateClockLocked(room)
	if clockSnapshot.Status == StatusTimeout {
		return RoomSnapshot{}, Conflict("TIMEOUT", "Current player lost on time.")
	}

	turn := normalizeTurn(room.Game.Position().Turn())
	if turn != *session.Color {
		return RoomSnapshot{}, Forbidden("NOT_YOUR_TURN", "It is not your turn.")
	}

	from = strings.ToLower(strings.TrimSpace(from))
	to = strings.ToLower(strings.TrimSpace(to))
	moveStr := from + to
	if promotion != "" {
		moveStr += strings.ToLower(strings.TrimSpace(promotion))
	}

	validMoves := room.Game.ValidMoves()
	var selectedMove *chess.Move
	for _, candidate := range validMoves {
		if candidate.String() == moveStr {
			selectedMove = candidate
			break
		}
	}
	if selectedMove == nil {
		return RoomSnapshot{}, BadRequest("INVALID_MOVE", "Illegal move.")
	}

	piece := pieceCodeAt(room.Game.Position(), from)
	san := room.Notation.Encode(room.Game.Position(), selectedMove)
	if err := room.Game.Move(selectedMove); err != nil {
		return RoomSnapshot{}, BadRequest("INVALID_MOVE", "Illegal move.")
	}

	room.MoveSAN = append(room.MoveSAN, san)
	room.LastMove = &LastMove{
		From: from,
		To:   to,
		SAN:  san,
	}

	if *session.Color == PlayerWhite {
		room.WhiteTimeMs += room.IncrementMs
	} else {
		room.BlackTimeMs += room.IncrementMs
	}

	room.MoveLog = append(room.MoveLog, MoveHistoryEntry{
		From:        from,
		To:          to,
		SAN:         san,
		Piece:       piece,
		CreatedAt:   time.Now().UnixMilli(),
		WhiteTimeMs: room.WhiteTimeMs,
		BlackTimeMs: room.BlackTimeMs,
	})
	// a move declines a pending draw offer
	room.DrawOffer = nil

	outcome := room.Game.Outcome()
	method := room.Game.Method()
	now := time.Now().UnixMilli()

	switch outcome {
	case chess.WhiteWon, chess.BlackWon:
		room.Status = StatusCheckmate
		room.Winner = outcomeWinner(outcome)
		room.DrawReason = nil
		room.ActiveSince = nil
		room.UpdatedAt = now
		return s.emitLocked(room, "game-over"), nil
	case chess.Draw:
		room.Status = StatusDraw
		room.Winner = nil
		room.DrawReason = methodToDrawReason(method)
		room.ActiveSince = nil
		room.UpdatedAt = now
		return s.emitLocked(room, "game-over"), nil
	default:
		room.Status = StatusActive
		room.Winner = nil
		room.DrawReason = nil
		room.ActiveSince = &now
		room.UpdatedAt = now
		return s.emitLocked(room, "move"), nil
	}
}

func (s *RoomStore) Resign(roomID, token string) (RoomSnapshot, *ChessAPIError) {
	s.mu.Lock()
	defer s.mu.Unlock()

	room, apiErr := s.getRoomLocked(roomID)
	if apiErr != nil {
		return RoomSnapshot{}, apiErr
	}
	session, ok := room.SessionsByToken[token]
	if !ok {
		return RoomSnapshot{}, Unauthorized("INVALID_TOKEN", "Invalid player session token.")
	}
	if session.Color == nil {
		return RoomSnapshot{}, Forbidden("SPECTATOR_FORBIDDEN", "Spectators cannot resign.")
	}
	if room.Status != StatusActive && room.Status != StatusWaiting {
		return RoomSnapshot{}, Conflict("GAME_FINISHED", "Game is already finished.")
	}

	if *session.Color == PlayerWhite {
		winner := PlayerBlack
		room.Winner = &winner
		room.Game.Resign(chess.White)
	} else {
		winner := PlayerWhite
		room.Winner = &winner
		room.Game.Resign(chess.Black)
	}
	room.Status = StatusCheckmate
	reason := session.Name + " resigned"
	room.DrawReason = &reason
	room.ActiveSince = nil
	room.UpdatedAt = time.Now().UnixMilli()
	return s.emitLocked(room, "resigned"), nil
}

// SendChatMessage mirrors the whitelist based quick chat of the Next.js store.
func (s *RoomStore) SendChatMessage(roomID, token, kind, value string) (RoomSnapshot, *ChessAPIError) {
	s.mu.Lock()
	defer s.mu.Unlock()

	room, apiErr := s.getRoomLocked(roomID)
	if apiErr != nil {
		return RoomSnapshot{}, apiErr
	}
	session, ok := room.SessionsByToken[token]
	if !ok {
		return RoomSnapshot{}, Unauthorized("INVALID_TOKEN", "Invalid player session token.")
	}
	if session.Color == nil {
		return RoomSnapshot{}, Forbidden("SPECTATOR_FORBIDDEN", "Spectators cannot send chat messages.")
	}
	if kind != "text" && kind != "sticker" {
		return RoomSnapshot{}, BadRequest("INVALID_CHAT_KIND", "Chat kind must be text or sticker.")
	}
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return RoomSnapshot{}, BadRequest("INVALID_CHAT_MESSAGE", "Chat message cannot be empty.")
	}
	if len([]rune(trimmed)) > maxChatValueLength {
		return RoomSnapshot{}, BadRequest("INVALID_CHAT_MESSAGE", "Chat message is too long.")
	}
	if kind == "text" && !allowedChatTexts[trimmed] {
		return RoomSnapshot{}, BadRequest("INVALID_CHAT_MESSAGE", "This quick chat text is not allowed.")
	}
	if kind == "sticker" && !allowedChatStickers[trimmed] {
		return RoomSnapshot{}, BadRequest("INVALID_CHAT_MESSAGE", "This sticker is not allowed.")
	}

	room.ChatLog = append(room.ChatLog, ChatMessage{
		ID:          uuid.NewString(),
		SenderColor: *session.Color,
		SenderName:  session.Name,
		Type:        kind,
		Value:       trimmed,
		CreatedAt:   time.Now().UnixMilli(),
	})
	if len(room.ChatLog) > maxChatMessages {
		room.ChatLog = room.ChatLog[len(room.ChatLog)-maxChatMessages:]
	}
	room.UpdatedAt = time.Now().UnixMilli()
	return s.emitLocked(room, "chat"), nil
}

// OfferDraw records a draw offer or accepts a pending one. Accepting without a
// pending opponent offer is rejected so a player cannot force a draw unilaterally.
func (s *RoomStore) OfferDraw(roomID, token string, accept bool) (RoomSnapshot, *ChessAPIError) {
	s.mu.Lock()
	defer s.mu.Unlock()

	room, apiErr := s.getRoomLocked(roomID)
	if apiErr != nil {
		return RoomSnapshot{}, apiErr
	}
	session, ok := room.SessionsByToken[token]
	if !ok {
		return RoomSnapshot{}, Unauthorized("INVALID_TOKEN", "Invalid player session token.")
	}
	if session.Color == nil {
		return RoomSnapshot{}, Forbidden("SPECTATOR_FORBIDDEN", "Spectators cannot offer draw.")
	}
	if room.Status != StatusActive {
		return RoomSnapshot{}, Conflict("GAME_FINISHED", "Game is not active.")
	}

	finishDraw := func() RoomSnapshot {
		reason := "Draw by agreement"
		room.Status = StatusDraw
		room.Winner = nil
		room.DrawReason = &reason
		room.DrawOffer = nil
		room.ActiveSince = nil
		room.UpdatedAt = time.Now().UnixMilli()
		return s.emitLocked(room, "game-over")
	}

	pending := room.DrawOffer
	if accept {
		if pending == nil {
			return RoomSnapshot{}, Conflict("DRAW_NOT_OFFERED", "No draw offer is pending.")
		}
		if pending.FromPlayerID == session.PlayerID {
			return RoomSnapshot{}, Conflict("DRAW_NOT_OFFERED", "You cannot accept your own draw offer.")
		}
		return finishDraw(), nil
	}

	if pending != nil && pending.FromPlayerID == session.PlayerID {
		return RoomSnapshot{}, Conflict("DRAW_OFFER_PENDING", "Your draw offer is already waiting for a reply.")
	}
	// offering while the opponent already offered is treated as accepting it
	if pending != nil {
		return finishDraw(), nil
	}

	room.DrawOffer = &DrawOffer{
		FromPlayerID:   session.PlayerID,
		FromPlayerName: session.Name,
	}
	room.ChatLog = append(room.ChatLog, ChatMessage{
		ID:          uuid.NewString(),
		SenderColor: *session.Color,
		SenderName:  session.Name,
		Type:        "text",
		Value:       session.Name + " offers a draw",
		CreatedAt:   time.Now().UnixMilli(),
	})
	if len(room.ChatLog) > maxChatMessages {
		room.ChatLog = room.ChatLog[len(room.ChatLog)-maxChatMessages:]
	}
	room.UpdatedAt = time.Now().UnixMilli()
	return s.emitLocked(room, "chat"), nil
}

// OfferRematch registers a rematch request for a finished game.
func (s *RoomStore) OfferRematch(roomID, token string) (RoomSnapshot, *ChessAPIError) {
	s.mu.Lock()
	defer s.mu.Unlock()

	room, apiErr := s.getRoomLocked(roomID)
	if apiErr != nil {
		return RoomSnapshot{}, apiErr
	}
	session, ok := room.SessionsByToken[token]
	if !ok {
		return RoomSnapshot{}, Unauthorized("INVALID_TOKEN", "Invalid player session token.")
	}
	if session.Color == nil {
		return RoomSnapshot{}, Forbidden("SPECTATOR_FORBIDDEN", "Spectators cannot offer rematch.")
	}
	if room.Status == StatusActive || room.Status == StatusWaiting {
		return RoomSnapshot{}, Conflict("GAME_NOT_FINISHED", "Game is still in progress.")
	}

	opponentColor := PlayerBlack
	if *session.Color == PlayerBlack {
		opponentColor = PlayerWhite
	}
	opponentPlayer := room.Players.White
	if opponentColor == PlayerBlack {
		opponentPlayer = room.Players.Black
	}
	if opponentPlayer == nil {
		return RoomSnapshot{}, NotFound("OPPONENT_NOT_FOUND", "Opponent not found.")
	}

	opponentSession := (*sessionRecord)(nil)
	for _, candidate := range room.SessionsByToken {
		if candidate.PlayerID == opponentPlayer.ID {
			opponentSession = candidate
			break
		}
	}
	if opponentSession == nil {
		return RoomSnapshot{}, NotFound("OPPONENT_NOT_FOUND", "Opponent session not found.")
	}

	for _, other := range s.rooms {
		if other.ID == room.ID {
			continue
		}
		if other.Status != StatusActive && other.Status != StatusWaiting {
			continue
		}
		for _, candidate := range other.SessionsByToken {
			if candidate.PlayerID == opponentPlayer.ID {
				return RoomSnapshot{}, Conflict("OPPONENT_IN_GAME", "حریف در حال بازی کردن است.")
			}
		}
	}

	room.RematchOffer = &RematchOffer{
		FromPlayerID:   session.PlayerID,
		FromPlayerName: session.Name,
		TimeControlMs:  room.TimeControlMs,
		IncrementMs:    room.IncrementMs,
	}
	room.UpdatedAt = time.Now().UnixMilli()
	return s.emitLocked(room, "rematch-offer"), nil
}

// AcceptRematch creates a fresh room for both players with randomized colors and
// notifies the offerer over SSE.
func (s *RoomStore) AcceptRematch(roomID, token string) (RoomSnapshot, RoomSession, *ChessAPIError) {
	s.mu.Lock()
	defer s.mu.Unlock()

	room, apiErr := s.getRoomLocked(roomID)
	if apiErr != nil {
		return RoomSnapshot{}, RoomSession{}, apiErr
	}
	acceptor, ok := room.SessionsByToken[token]
	if !ok {
		return RoomSnapshot{}, RoomSession{}, Unauthorized("INVALID_TOKEN", "Invalid player session token.")
	}
	if acceptor.Color == nil {
		return RoomSnapshot{}, RoomSession{}, Forbidden("SPECTATOR_FORBIDDEN", "Spectators cannot accept rematch.")
	}
	if room.RematchOffer == nil {
		return RoomSnapshot{}, RoomSession{}, Conflict("NO_REMATCH_OFFER", "No rematch offer found.")
	}
	if room.RematchOffer.FromPlayerID == acceptor.PlayerID {
		return RoomSnapshot{}, RoomSession{}, Conflict("SELF_REMATCH", "Cannot accept your own rematch offer.")
	}

	offererSession := (*sessionRecord)(nil)
	for _, candidate := range room.SessionsByToken {
		if candidate.PlayerID == room.RematchOffer.FromPlayerID {
			offererSession = candidate
			break
		}
	}
	if offererSession == nil {
		return RoomSnapshot{}, RoomSession{}, NotFound("OFFERER_NOT_FOUND", "Rematch offerer not found.")
	}

	nowMs := time.Now().UnixMilli()
	var newRoomID string
	for {
		candidate := randomRoomID()
		if _, exists := s.rooms[candidate]; !exists {
			newRoomID = candidate
			break
		}
	}

	offererIsWhite := rand.Intn(2) == 0
	whiteName, whitePlayerID := offererSession.Name, offererSession.PlayerID
	blackName, blackPlayerID := acceptor.Name, acceptor.PlayerID
	if !offererIsWhite {
		whiteName, whitePlayerID, blackName, blackPlayerID = blackName, blackPlayerID, whiteName, whitePlayerID
	}

	whiteToken := uuid.NewString()
	blackToken := uuid.NewString()
	whiteColor := PlayerWhite
	blackColor := PlayerBlack

	newRoom := &roomState{
		ID:              newRoomID,
		Status:          StatusActive,
		Game:            chess.NewGame(),
		Notation:        chess.AlgebraicNotation{},
		SessionsByToken: map[string]*sessionRecord{},
		Subscribers:     map[int64]chan roomEvent{},
		EventSeq:        1,
		TimeControlMs:   room.RematchOffer.TimeControlMs,
		IncrementMs:     room.RematchOffer.IncrementMs,
		WhiteTimeMs:     room.RematchOffer.TimeControlMs,
		BlackTimeMs:     room.RematchOffer.TimeControlMs,
		ActiveSince:     &nowMs,
		CreatedAt:       nowMs,
		UpdatedAt:       nowMs,
	}
	newRoom.Players.White = &RoomPlayer{ID: whitePlayerID, Name: whiteName, Color: PlayerWhite}
	newRoom.Players.Black = &RoomPlayer{ID: blackPlayerID, Name: blackName, Color: PlayerBlack}
	newRoom.SessionsByToken[whiteToken] = &sessionRecord{
		Token: whiteToken, PlayerID: whitePlayerID, Color: &whiteColor, Name: whiteName, ClientID: offererSession.ClientID,
	}
	newRoom.SessionsByToken[blackToken] = &sessionRecord{
		Token: blackToken, PlayerID: blackPlayerID, Color: &blackColor, Name: blackName, ClientID: acceptor.ClientID,
	}

	s.rooms[newRoomID] = newRoom
	s.cleanupExpiredLocked(time.Now())

	room.RematchOffer = nil
	room.UpdatedAt = nowMs

	offererNewSession := newRoom.SessionsByToken[whiteToken]
	if offererSession.PlayerID != whitePlayerID {
		offererNewSession = newRoom.SessionsByToken[blackToken]
	}

	newRoomSnapshot := s.snapshotForLocked(newRoom)
	oldRoomSnapshot := s.snapshotForLocked(room)
	oldRoomSnapshot.RematchOffer = &RematchOffer{
		FromPlayerID:   offererSession.PlayerID,
		FromPlayerName: offererSession.Name,
		TimeControlMs:  newRoom.TimeControlMs,
		IncrementMs:    newRoom.IncrementMs,
	}
	s.broadcastRematchAcceptedLocked(room, newRoomSnapshot, offererNewSession)

	s.emitLocked(newRoom, "room-created")

	acceptorNewToken := blackToken
	if !offererIsWhite {
		acceptorNewToken = whiteToken
	}
	return newRoomSnapshot, RoomSession{
		Token:    acceptorNewToken,
		PlayerID: acceptor.PlayerID,
		Color:    cloneColor(acceptor.Color),
		Name:     acceptor.Name,
	}, nil
}

// broadcastRematchAcceptedLocked notifies the offerer about the new room.
func (s *RoomStore) broadcastRematchAcceptedLocked(room *roomState, newRoomSnapshot RoomSnapshot, offererSession *sessionRecord) {
	event := roomEvent{
		ID:     room.EventSeq,
		Type:   "rematch-accepted",
		RoomID: room.ID,
		At:     time.Now().UnixMilli(),
	}
	room.EventSeq++
	payload := map[string]any{
		"roomId":         room.ID,
		"status":         room.Status,
		"fen":            room.Game.FEN(),
		"pgn":            buildPGN(room.MoveSAN),
		"turn":           normalizeTurn(room.Game.Position().Turn()),
		"winner":         cloneColor(room.Winner),
		"drawReason":     cloneString(room.DrawReason),
		"lastMove":       cloneLastMove(room.LastMove),
		"moves":          cloneMoveLog(room.MoveLog),
		"chatMessages":   cloneChatLog(room.ChatLog),
		"players":        RoomPlayers{White: clonePlayer(room.Players.White), Black: clonePlayer(room.Players.Black)},
		"spectatorCount": spectatorCountLocked(room),
		"timeControlMs":  room.TimeControlMs,
		"incrementMs":    room.IncrementMs,
		"whiteTimeMs":    room.WhiteTimeMs,
		"blackTimeMs":    room.BlackTimeMs,
		"activeSince":    cloneInt64Pointer(room.ActiveSince),
		"createdAt":      room.CreatedAt,
		"updatedAt":      room.UpdatedAt,
		"rematchOffer": &RematchOffer{
			FromPlayerID:   offererSession.PlayerID,
			FromPlayerName: offererSession.Name,
			TimeControlMs:  newRoomSnapshot.TimeControlMs,
			IncrementMs:    newRoomSnapshot.IncrementMs,
		},
		"newRoomId":       newRoomSnapshot.RoomID,
		"newRoomSnapshot": newRoomSnapshot,
		"newSession": RoomSession{
			Token:    offererSession.Token,
			PlayerID: offererSession.PlayerID,
			Color:    cloneColor(offererSession.Color),
			Name:     offererSession.Name,
		},
	}
	for _, ch := range room.Subscribers {
		select {
		case ch <- eventWithSnapshot(event, payload):
		default:
		}
	}
}

func (s *RoomStore) Subscribe(roomID string) (<-chan roomEvent, func(), *ChessAPIError) {
	s.mu.Lock()
	defer s.mu.Unlock()

	room, apiErr := s.getRoomLocked(roomID)
	if apiErr != nil {
		return nil, nil, apiErr
	}
	ch := make(chan roomEvent, 64)
	subID := room.SubSeq
	room.SubSeq++
	room.Subscribers[subID] = ch

	unsubscribe := func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		target, exists := s.rooms[room.ID]
		if !exists {
			return
		}
		sub, ok := target.Subscribers[subID]
		if ok {
			delete(target.Subscribers, subID)
			close(sub)
		}
	}
	return ch, unsubscribe, nil
}

func (s *RoomStore) DescribeStoreMode() map[string]any {
	return map[string]any{
		"storeMode":          "memory",
		"singleInstanceOnly": true,
	}
}
