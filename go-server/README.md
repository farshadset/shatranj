# Go Realtime Chess API

This service is the realtime backend for the chess app.

## Stack

- Go 1.22+
- `github.com/notnil/chess` for move legality and game rules

## API

- `GET /api/health`
- `POST /api/chess/rooms`
- `GET /api/chess/rooms/:roomId`
- `POST /api/chess/rooms/:roomId/join`
- `POST /api/chess/rooms/:roomId/move`
- `POST /api/chess/rooms/:roomId/resign`
- `POST /api/chess/rooms/:roomId/chat`
- `POST /api/chess/rooms/:roomId/draw`
- `POST /api/chess/rooms/:roomId/rematch`
- `POST /api/chess/rooms/:roomId/rematch/accept`
- `GET /api/chess/rooms/:roomId/events` (SSE)

## Matchmaking and social features

`POST /api/chess/rooms` accepts the same body as the Next.js route. With
`quickMatch: true` the player is paired with the oldest waiting quick match room
that has a compatible time control, otherwise a new queued room is created. Only
rooms created through this flag enter the queue, so private invite and rematch
rooms are never auto-matched.

- `clientId` lets the store reject self-matching and lets a rematch carry browser
  identity into the new room.
- `matchAnyTimeControl` matches any time control and falls back to 24h+0.
- `excludeRoomId` skips one specific room (used when re-queueing).

Chat accepts only whitelisted quick texts and stickers, keeps the last 30
messages, and is broadcast as a `chat` event. A draw offer is broadcast as a
chat message and can be accepted or declined; playing a move declines it.
Rematches create a new room with re-randomized colors, and the offerer receives
a `rematch-accepted` event carrying `newRoomId`, `newRoomSnapshot`, and its
`newSession`.

## SSE events

`connected`, `snapshot`, `room-created`, `player-joined`, `move`, `chat`,
`resigned`, `game-over`, `rematch-offer`, `rematch-accepted`.

## Run locally

```bash
cd go-server
go run .
```

Default port is `4000`.

## Environment variables

- `GO_CHESS_PORT` (default: `4000`)
- `CHESS_STORE_MODE` (current supported value: `memory`)
- `CHESS_ROOM_STORE_MAX_ROOMS` (default: `500`)
- `CHESS_ROOM_STORE_TTL_MS` (default: `21600000`)

