#!/usr/bin/env bash
# Regenerate the spoken test voicemails in features/fixtures/ (macOS only: uses `say`).
# Output: 16 kHz mono 16-bit PCM WAV, the same format the recorder page produces.
# The expected transcript/summary values live in the .feature files, so if you
# change a script here, update the scenarios that use it.
set -euo pipefail
cd "$(dirname "$0")/../features/fixtures"

make() { # name voice text
  say -v "$2" -o "$1.wav" --file-format=WAVE --data-format=LEI16@16000 "$3"
  echo "✓ $1.wav"
}

make plumber_urgent Samantha \
  "Hi, this is Dana Whitfield from Acme Plumbing. I'm calling about the leak in the basement. \
Please call me back at 555-123-4567, extension 204. I can come by tomorrow at 3 PM. \
This is urgent, the water is getting worse."

make orientation_friday Daniel \
  "Hello, this is Priya Shah. I'd like to sign up for the volunteer orientation on Friday at 10:30 in the morning. \
You can reach me at 617-555-0199. Thanks so much."

make package_no_details Samantha \
  "Hey, just letting you know the package you ordered has arrived at the front desk. \
No rush, you can pick it up whenever you get a chance."

make partial_number Fred \
  "Hi, it's Marcus. Give me a call back at 555, 12... actually, never mind, I'll just try you again later this week."

make preamble_yesterday Samantha \
  "Received yesterday at 10:59 PM. \
Hi, this is Sam Okafor from Greenway Kennels. I'm calling about the boarding forms. \
Can you call me back on Friday at 2 PM? My number is 413-555-0172. Thanks."

make preamble_end Daniel \
  "Hi, this is Rosa Diaz. My dog started limping yesterday around 4 PM and he won't put weight on his back leg. \
Please call me at 508-555-0143. Received today at 7:45 AM."
