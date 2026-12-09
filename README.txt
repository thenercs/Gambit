GAMBIT ENGINE FILES

This folder holds Stockfish.js 19 (lite, single-threaded) used to estimate the
accuracy of your finished games:
  stockfish-19-lite-single.js
  stockfish-19-lite-single.wasm   (must stay next to the .js with the same base name)

Stockfish is free software under the GPLv3 (https://github.com/nmrugg/stockfish.js).
To use a newer version, replace both files with the new pair; Gambit also
recognises the names stockfish.js / stockfish.wasm.

LICENSE
Stockfish is distributed under the GNU General Public License version 3. The full
licence text is in COPYING.txt in this folder. The source code of this exact build
is available at https://github.com/nmrugg/stockfish.js (Stockfish itself:
https://github.com/official-stockfish/Stockfish). Gambit talks to the engine only
through the standard UCI text protocol.
