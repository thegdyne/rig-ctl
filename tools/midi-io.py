"""MIDI for lib/midi-io.js: everything on macOS, and stream on Linux too (mido over
ALSA). Needs mido and python-rtmidi.

usage: midi-io.py list                        output port names
       midi-io.py inputs                      input port names
       midi-io.py send <port name> <file.syx>
       midi-io.py listen <port name>          print messages as hex until interrupted
       midi-io.py receive <port name>         like listen, SysEx only; "ready" on stderr
       midi-io.py stream <in port> <out port> <virtual port name>
                                              two-way, JSON lines, until stdin ends

stream writes {"ready": true}, then {"from": "device", "data": "<hex>"} for each
message received. It reads {"to": "device" or "virtual", "data": "<hex>"}; with
"at_exit": true the message is held and sent to the device when stdin ends.

A SysEx file over PACED_FROM bytes is sent with CoreMIDI's MIDISendSysex, which
paces it at MIDI wire speed (3125 bytes/s unless the device says otherwise) and
reports when it has all gone.
"""
import ctypes
import json
import signal
import sys
import threading
import time

try:
    import mido
    import rtmidi  # noqa: F401  (mido's backend)
except ImportError as error:
    sys.exit(f"{error}. Install mido and python-rtmidi, or set RIG_PYTHON.")


PACED_FROM = 4096
FRAMEWORKS = "/System/Library/Frameworks/{0}.framework/{0}"


class SysexRequest(ctypes.Structure):
    """MIDISysexSendRequest from CoreMIDI/MIDIServices.h (naturally aligned)."""

    _fields_ = [
        ("destination", ctypes.c_uint32),
        ("data", ctypes.c_void_p),
        ("bytesToSend", ctypes.c_uint32),
        ("complete", ctypes.c_ubyte),
        ("reserved", ctypes.c_ubyte * 3),
        ("completionProc", ctypes.c_void_p),
        ("completionRefCon", ctypes.c_void_p),
    ]


def send_paced(name, data):
    midi = ctypes.CDLL(FRAMEWORKS.format("CoreMIDI"))
    core = ctypes.CDLL(FRAMEWORKS.format("CoreFoundation"))
    core.CFStringCreateWithCString.restype = ctypes.c_void_p
    core.CFStringCreateWithCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32]
    core.CFStringGetCString.argtypes = [
        ctypes.c_void_p, ctypes.c_char_p, ctypes.c_long, ctypes.c_uint32]
    midi.MIDIGetDestination.restype = ctypes.c_uint32
    midi.MIDIGetDestination.argtypes = [ctypes.c_ulong]
    midi.MIDIGetNumberOfDestinations.restype = ctypes.c_ulong
    midi.MIDIObjectGetStringProperty.argtypes = [
        ctypes.c_uint32, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
    utf8 = 0x08000100

    client = ctypes.c_uint32()
    title = core.CFStringCreateWithCString(None, b"rig", utf8)
    midi.MIDIClientCreate(ctypes.c_void_p(title), None, None, ctypes.byref(client))

    def display_name(endpoint):
        key = ctypes.c_void_p.in_dll(midi, "kMIDIPropertyDisplayName")
        value = ctypes.c_void_p()
        if midi.MIDIObjectGetStringProperty(endpoint, key, ctypes.byref(value)):
            return None
        text = ctypes.create_string_buffer(256)
        core.CFStringGetCString(value, text, len(text), utf8)
        return text.value.decode()

    endpoints = [midi.MIDIGetDestination(i) for i in range(midi.MIDIGetNumberOfDestinations())]
    matches = [e for e in endpoints if display_name(e) == name]
    if len(matches) != 1:
        sys.exit(f"{len(matches)} CoreMIDI destinations named {name!r}; nothing sent")

    buffer = ctypes.create_string_buffer(data, len(data))
    done = ctypes.CFUNCTYPE(None, ctypes.c_void_p)(lambda request: None)
    request = SysexRequest(
        destination=matches[0],
        data=ctypes.addressof(buffer),
        bytesToSend=len(data),
        completionProc=ctypes.cast(done, ctypes.c_void_p),
    )
    status = midi.MIDISendSysex(ctypes.byref(request))
    if status:
        sys.exit(f"MIDISendSysex failed: {status}")
    deadline = time.monotonic() + 2 * len(data) / 3125 + 10
    while not request.complete:
        if time.monotonic() > deadline:
            left = request.bytesToSend
            request.complete = 1  # asks CoreMIDI to abandon the request
            time.sleep(0.5)
            sys.exit(f"send timed out with {left} of {len(data)} bytes unsent")
        time.sleep(0.05)
    time.sleep(0.5)  # let the driver finish before the process exits


def stream(in_name, out_name, virtual_name):
    # The parent decides when to stop, by closing stdin.
    for number in (signal.SIGINT, signal.SIGHUP):
        signal.signal(number, signal.SIG_IGN)
    lock = threading.Lock()

    def emit(line):
        with lock:
            print(json.dumps(line), flush=True)

    def received(message):
        emit({"from": "device", "data": bytes(message.bytes()).hex()})

    at_exit = []
    with mido.open_output(out_name) as device, \
            mido.open_output(virtual_name, virtual=True) as virtual, \
            mido.open_input(in_name, callback=received):
        ports = {"device": device, "virtual": virtual}
        emit({"ready": True})
        try:
            for line in sys.stdin:
                request = json.loads(line)
                message = mido.Message.from_bytes(bytes.fromhex(request["data"]))
                if request.get("at_exit"):
                    at_exit.append(message)
                else:
                    ports[request["to"]].send(message)
        finally:
            for message in at_exit:
                device.send(message)
            time.sleep(0.5)  # let CoreMIDI finish before the ports close


def main(args):
    if args == ["list"]:
        for name in mido.get_output_names():
            print(name)
    elif args == ["inputs"]:
        for name in mido.get_input_names():
            print(name)
    elif len(args) == 3 and args[0] == "send":
        with open(args[2], "rb") as file:
            data = file.read()
        messages = mido.parse_all(data)
        if len(data) > PACED_FROM:
            if any(message.type != "sysex" for message in messages):
                sys.exit("only SysEx files can be sent paced")
            for message in messages:
                send_paced(args[1], bytes(message.bytes()))
            return
        with mido.open_output(args[1]) as port:
            for message in messages:
                port.send(message)
            time.sleep(0.5)  # let CoreMIDI finish before the port closes
    elif len(args) == 2 and args[0] == "listen":
        with mido.open_input(args[1]) as port:
            for message in port:
                print(message.hex(), flush=True)
    elif len(args) == 2 and args[0] == "receive":
        with mido.open_input(args[1]) as port:
            print("ready", file=sys.stderr, flush=True)
            for message in port:
                if message.type == "sysex":
                    print(message.hex(), flush=True)
    elif len(args) == 4 and args[0] == "stream":
        stream(*args[1:])
    else:
        sys.exit(__doc__)


try:
    main(sys.argv[1:])
except KeyboardInterrupt:
    pass
except (OSError, ValueError) as error:
    sys.exit(str(error))
