package main

type PlayerColor string

const (
	PlayerWhite PlayerColor = "white"
	PlayerBlack PlayerColor = "black"
)

type RoomStatus string

const (
	StatusWaiting   RoomStatus = "waiting"
	StatusActive    RoomStatus = "active"
	StatusCheckmate RoomStatus = "checkmate"
	StatusDraw      RoomStatus = "draw"
	StatusTimeout   RoomStatus = "timeout"
)

type RoomPlayer struct {
	ID    string      `json:"id"`
	Name  string      `json:"name"`
	Color PlayerColor `json:"color"`
}

type LastMove struct {
	From string `json:"from"`
	To   string `json:"to"`
	SAN  string `json:"san"`
}

type MoveHistoryEntry struct {
	From        string `json:"from"`
	To          string `json:"to"`
	SAN         string `json:"san"`
	Piece       string `json:"piece"`
	CreatedAt   int64  `json:"createdAt"`
	WhiteTimeMs int64  `json:"whiteTimeMs"`
	BlackTimeMs int64  `json:"blackTimeMs"`
}

type ChatMessage struct {
	ID          string      `json:"id"`
	SenderColor PlayerColor `json:"senderColor"`
	SenderName  string      `json:"senderName"`
	Type        string      `json:"type"`
	Value       string      `json:"value"`
	CreatedAt   int64       `json:"createdAt"`
}

type RematchOffer struct {
	FromPlayerID   string `json:"fromPlayerId"`
	FromPlayerName string `json:"fromPlayerName"`
	TimeControlMs  int64  `json:"timeControlMs"`
	IncrementMs    int64  `json:"incrementMs"`
}

type DrawOffer struct {
	FromPlayerID   string `json:"fromPlayerId"`
	FromPlayerName string `json:"fromPlayerName"`
}

type RoomPlayers struct {
	White *RoomPlayer `json:"white"`
	Black *RoomPlayer `json:"black"`
}

type RoomSnapshot struct {
	RoomID         string             `json:"roomId"`
	Status         RoomStatus         `json:"status"`
	FEN            string             `json:"fen"`
	PGN            string             `json:"pgn"`
	Turn           PlayerColor        `json:"turn"`
	Winner         *PlayerColor       `json:"winner"`
	DrawReason     *string            `json:"drawReason"`
	LastMove       *LastMove          `json:"lastMove"`
	Moves          []MoveHistoryEntry `json:"moves"`
	ChatMessages   []ChatMessage      `json:"chatMessages"`
	Players        RoomPlayers        `json:"players"`
	SpectatorCount int                `json:"spectatorCount"`
	TimeControlMs  int64              `json:"timeControlMs"`
	IncrementMs    int64              `json:"incrementMs"`
	WhiteTimeMs    int64              `json:"whiteTimeMs"`
	BlackTimeMs    int64              `json:"blackTimeMs"`
	ActiveSince    *int64             `json:"activeSince"`
	CreatedAt      int64              `json:"createdAt"`
	UpdatedAt      int64              `json:"updatedAt"`
	RematchOffer   *RematchOffer      `json:"rematchOffer,omitempty"`
	DrawOffer      *DrawOffer         `json:"drawOffer,omitempty"`
}

type RoomSession struct {
	Token    string       `json:"token"`
	PlayerID string       `json:"playerId"`
	Color    *PlayerColor `json:"color"`
	Name     string       `json:"name"`
}

type APIError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}
