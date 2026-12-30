#!/bin/bash
# Compile RTKLIB (engine/) to WebAssembly: build/rtkconv.js and build/rtkconv.wasm
# Needs Emscripten (emcc) on the PATH: https://emscripten.org
set -e
cd "$(dirname "$0")/.."
mkdir -p build

# Frequencies per satellite. 6 is what RTKLIB's own RTKCONV and PyRTKLIB use
NFREQ=${NFREQ:-6}

# -mno-nontrapping-fptoint: a NaN or out-of-range number converts to INT_MIN, as on a PC
emcc -std=gnu11 -O3 -w -mno-nontrapping-fptoint -Iengine/rtklib \
  -DENAGLO -DENAQZS -DENAGAL -DENACMP -DENAIRN -DNFREQ="$NFREQ" -DNEXOBS=3 \
  -DTRACE engine/app.c engine/detect.c engine/rtklib/*.c engine/rtklib/rcv/*.c -o build/rtkconv.js \
  -Wl,--wrap=fopen,--wrap=fclose -lworkerfs.js \
  -sMODULARIZE=1 -sEXPORT_NAME=createRtkconv -sENVIRONMENT=worker,node \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sMAXIMUM_MEMORY=2GB -sSTACK_SIZE=16MB \
  -sINCOMING_MODULE_JS_API=wasmBinary,print,printErr -sDYNAMIC_EXECUTION=0 -sFORCE_FILESYSTEM=1 \
  -sEXPORTED_RUNTIME_METHODS=FS,WORKERFS,HEAPU8,ccall -sEXPORTED_FUNCTIONS=_malloc,_free
ls -l build
