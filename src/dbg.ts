import { Chess } from 'chess.js'
import { reconstructPositions } from '@/lib/chess/anti-cheat/replay'
const SAN=['e4','e5','Nf3','Nc6','Bb5','a6','Ba4','Nf6','O-O','Be7','Re1','b5','Bb3','d6','c3','O-O','h3','Nb8','d4','Nbd7']
const moves = SAN.map((san,i)=>({ply:i+1,san,fromSquare:'e2',toSquare:'e4',createdAt:new Date(),whiteTimeMs:600000,blackTimeMs:600000}))
const pos = reconstructPositions(new Chess().fen(), moves)
console.log('positions:', pos?.length)
console.log('legalMoveCounts:', pos?.map(p=>p.legalMoveCount).join(','))
