"""Kids TV: remote control for the kitchen tablet's player page.

The page (www/kids-tv/player.html) isn't a media player HA can reach, and the tablet's
kiosk app has no way to send it keys (no Shizuku). So HA leaves commands in a small
file the page polls every couple of seconds: www/kids-tv/control.json, served at
/local/kids-tv/control.json. Each command gets a new seq; the page acts on a seq it
hasn't seen, and ignores whatever was there when it loaded.
Used by script.kids_tv_tablet_play_pause (packages/kids_tv.yaml).
"""
import json
import os
import time

CONTROL_FILE = "/config/www/kids-tv/control.json"
COMMANDS = ("playpause", "play", "pause")


@pyscript_compile
def _write_control(command):
    data = {"seq": int(time.time() * 1000), "cmd": command}
    tmp = CONTROL_FILE + ".tmp"
    with open(tmp, "w") as file:
        json.dump(data, file)
    os.replace(tmp, CONTROL_FILE)


@service
def kids_tv_tablet_command(command="playpause"):
    """yaml
name: Kids TV - tablet player command
description: Sends play/pause to the kitchen tablet's Kids TV player page.
fields:
  command:
    name: Command
    required: true
    default: playpause
    selector:
      select:
        options: [playpause, play, pause]
"""
    if command not in COMMANDS:
        raise ValueError(f"Unknown command {command}, use one of {COMMANDS}")
    task.executor(_write_control, command)
