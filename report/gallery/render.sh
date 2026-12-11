#!/bin/sh
# Renders the Upwork gallery images (1600x1200, 4:3) from gallery.html. Run from anywhere: sh report/gallery/render.sh
set -e
cd "$(dirname "$0")"
CHROME="${CHROME_PATH:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
enc() { printf %s "$1" | sed 's/ /%20/g;s/?/%3F/g;s/,/%2C/g;s/&/%26/g'; }
shot() { # out img eyebrow title url
  q="img=../screenshots/$2&eyebrow=$(enc "$3")&title=$(enc "$4")&url=$(enc "$5")"
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --allow-file-access-from-files --virtual-time-budget=4000 \
    --window-size=1600,1200 --screenshot="$PWD/$1" "file://$PWD/gallery.html?$q" >/dev/null 2>&1
  echo "$1"
}
# The Upwork cover: the 4:3 cover without the demo URL (Catalog images may not point off-platform).
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --virtual-time-budget=4000 --window-size=1600,1200 \
  --screenshot="$PWD/0-cover.png" "file://$PWD/../cover.html?nourl" >/dev/null 2>&1 && echo 0-cover.png
shot 1-answer.png live-bike-hire-answer-desktop.png "A BIKE HIRE SHOP" "Answers from your pages, with the source" "Port Alder Bike Hire (demo)"
shot 2-not-sure.png live-bike-hire-not-sure-desktop.png "NOT ON YOUR SITE?" "It says so, and emails the question to you" "Port Alder Bike Hire (demo)"
shot 3-language.png live-bike-hire-es-desktop.png "ANY LANGUAGE" "Answers in the visitor's language" "Port Alder Bike Hire (demo)"
shot 4-dashboard.png dashboard-busy-desktop-light.png "OWNER DASHBOARD" "See what visitors ask. Fill the gaps" "Owner dashboard (sample data)"
