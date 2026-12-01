#!/bin/bash
OUT="$(dirname "$0")/../out.txt"
echo "fast-a start" >> "$OUT"
echo "fast-a done"
sleep 0.5
echo "fast-a end" >> "$OUT"
