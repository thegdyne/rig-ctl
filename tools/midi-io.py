"""macOS MIDI for lib/midi-io.js. Needs mido and python-rtmidi.

usage: midi-io.py list                        output port names
       midi-io.py inputs                      input port names
       midi-io.py send <port name> <file.syx>
       midi-io.py listen <port name>          print messages as hex until interrupted
"""
import sys
import time

try:
    import mido
    import rtmidi  # noqa: F401  (mido's backend)
except ImportError as error:
    sys.exit(f"{error}. Install mido and python-rtmidi, or set RIG_PYTHON.")


def main(args):
    if args == ["list"]:
        for name in mido.get_output_names():
            print(name)
    elif args == ["inputs"]:
        for name in mido.get_input_names():
            print(name)
    elif len(args) == 3 and args[0] == "send":
        with open(args[2], "rb") as file:
            messages = mido.parse_all(file.read())
        with mido.open_output(args[1]) as port:
            for message in messages:
                port.send(message)
            time.sleep(0.5)  # let CoreMIDI finish before the port closes
    elif len(args) == 2 and args[0] == "listen":
        with mido.open_input(args[1]) as port:
            for message in port:
                print(message.hex(), flush=True)
    else:
        sys.exit(__doc__)


try:
    main(sys.argv[1:])
except KeyboardInterrupt:
    pass
except (OSError, ValueError) as error:
    sys.exit(str(error))
