#!/usr/bin/env node
'use strict'

// A stand-in for a native Stockfish, used to test the UCI transport and the
// pool's native slots without shipping an architecture-specific binary.
// It speaks just enough UCI: handshake, MultiPV search with info lines, and a
// bestmove. A position whose FEN is exactly "timeout" is never answered, so the
// timeout path can be tested too.
const readline = require('node:readline')

const rl = readline.createInterface({ input: process.stdin })
const moves = ['e2e4', 'd2d4', 'g1f3', 'c2c4']
let multipv = 1
let fen = ''

rl.on('line', (line) => {
  const command = line.trim()
  if (command === 'uci') {
    console.log('id name Fake UCI Engine')
    console.log('id author chillichess tests')
    console.log('uciok')
    return
  }
  if (command === 'isready') {
    console.log('readyok')
    return
  }
  if (command === 'ucinewgame') return
  if (command.startsWith('setoption name MultiPV')) {
    multipv = Number(command.split(' ').pop()) || 1
    return
  }
  if (command.startsWith('position fen ')) {
    fen = command.slice('position fen '.length)
    return
  }
  if (command === 'quit') process.exit(0)
  if (!command.startsWith('go')) return
  if (fen === 'timeout') return
  const depthMatch = command.match(/depth (\d+)/)
  const depth = depthMatch ? Number(depthMatch[1]) : 4
  for (let d = 1; d <= depth; d += 1) {
    for (let line = 1; line <= multipv; line += 1) {
      console.log(
        `info depth ${d} multipv ${line} score cp ${100 - d * 2 - line} pv ${moves[(line - 1) % moves.length]}`,
      )
    }
  }
  console.log(`bestmove ${moves[0]}`)
})
