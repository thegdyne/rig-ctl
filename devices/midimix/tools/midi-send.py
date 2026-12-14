"""macOS MIDI output for midimixctl. Needs mido and python-rtmidi.

usage: midi-send.py list
       midi-send.py send <port name> <file.syx>
"""
import sys
import time

try:
    import mido
    import rtmidi  # noqa: F401  (mido's backend)
except ImportError as error:
    sys.exit(f"{error}. Install mido and python-rtmidi, or set MIDIMIX_PYTHON.")


def main(args):
    if args == ["list"]:
        for name in mido.get_output_names():
            print(name)
    elif len(args) == 3 and args[0] == "send":
        with open(args[2], "rb") as file:
            message = mido.Message.from_bytes(file.read())
        with mido.open_output(args[1]) as port:
            port.send(message)
            time.sleep(0.5)  # let CoreMIDI finish before the port closes
    else:
        sys.exit(__doc__)


try:
    main(sys.argv[1:])
except (OSError, ValueError) as error:
    sys.exit(str(error))
