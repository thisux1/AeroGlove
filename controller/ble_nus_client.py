"""
BLE: connects to the drone's Nordic UART service, writes stock pyController packets and
listens to the telemetry, so it works with drone/ and with the factory pyDrone example.

Everything after start() happens in the BLE interrupt, one step per event. The control
loop never waits for the radio, and a lost connection goes back to scanning by itself.
"""

import bluetooth
import time

from protocol import pack_stock, unpack_telemetry

_IRQ_SCAN_RESULT = 5
_IRQ_SCAN_DONE = 6
_IRQ_PERIPHERAL_CONNECT = 7
_IRQ_PERIPHERAL_DISCONNECT = 8
_IRQ_GATTC_SERVICE_RESULT = 9
_IRQ_GATTC_SERVICE_DONE = 10
_IRQ_GATTC_CHARACTERISTIC_RESULT = 11
_IRQ_GATTC_CHARACTERISTIC_DONE = 12
_IRQ_GATTC_NOTIFY = 18

_NUS = bluetooth.UUID("6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
_NUS_RX = bluetooth.UUID("6E400002-B5A3-F393-E0A9-E50E24DCCA9E")
_ADV_NAMES = (0x08, 0x09)  # shortened and complete local name


def adv_name(adv_data):
    """Local name in an advertising payload, or None. MicroPython has no built-in for this."""
    data = bytes(adv_data)
    i = 0
    while i + 1 < len(data) and data[i]:
        if data[i + 1] in _ADV_NAMES:
            try:
                return data[i + 2:i + 1 + data[i]].decode()
            except UnicodeError:
                return None
        i += 1 + data[i]
    return None


class BleTx:
    period_ms = 50  # the factory receiver prints every byte and cannot follow 100 Hz
    RETRY_MS = 6000

    def __init__(self, name):
        self._name = name
        self._report = None
        self._ble = bluetooth.BLE()
        self._ble.active(True)
        self._ble.irq(self._irq)
        self._scan()

    def _scan(self):
        self._target = None
        self._conn = None
        self._service = None
        self._rx = None
        self._since = time.ticks_ms()
        try:
            self._ble.gap_scan(0, 30000, 30000)
            self._scanning = True
        except OSError:
            self._scanning = False  # radio busy; send() retries

    def _irq(self, event, data):
        if event == _IRQ_SCAN_RESULT:
            addr_type, addr, _, _, adv_data = data
            if self._target is None and adv_name(adv_data) == self._name:
                self._target = (addr_type, bytes(addr))  # addr is only valid inside the IRQ
                self._since = time.ticks_ms()
                self._ble.gap_scan(None)
        elif event == _IRQ_SCAN_DONE:
            self._scanning = False
            if self._target:
                self._ble.gap_connect(*self._target)
        elif event == _IRQ_PERIPHERAL_CONNECT:
            self._conn = data[0]
            self._ble.gattc_discover_services(self._conn)
        elif event == _IRQ_PERIPHERAL_DISCONNECT:
            self._scan()
        elif event == _IRQ_GATTC_SERVICE_RESULT:
            _, start, end, uuid = data
            if uuid == _NUS:
                self._service = (start, end)
        elif event == _IRQ_GATTC_SERVICE_DONE:
            if self._service:
                self._ble.gattc_discover_characteristics(self._conn, *self._service)
        elif event == _IRQ_GATTC_CHARACTERISTIC_RESULT:
            if data[4] == _NUS_RX:
                self._rx = data[2]
        elif event == _IRQ_GATTC_CHARACTERISTIC_DONE:
            if self._rx is not None:
                print("BLE connected to", self._name)
        elif event == _IRQ_GATTC_NOTIFY:
            # MicroPython notifies without waiting for a subscription, so there is none here.
            self._report = bytes(data[2])  # only valid inside the IRQ

    def send(self, cmd, temp_c):
        if not self.linked():
            self._recover()
            return
        try:
            self._ble.gattc_write(self._conn, self._rx, pack_stock(cmd))
        except OSError:
            pass  # disconnects arrive as an event; a full buffer clears by itself

    def receive(self):
        """Newest Telemetry, or None when nothing arrived since the last call."""
        report, self._report = self._report, None
        return unpack_telemetry(report)

    def _recover(self):
        """Restart a handshake that stopped half-way, for example without the UART service."""
        if self._scanning or time.ticks_diff(time.ticks_ms(), self._since) < self.RETRY_MS:
            return
        if self._conn is not None:
            self._since = time.ticks_ms()
            try:
                self._ble.gap_disconnect(self._conn)
                return  # the disconnect event starts the next scan
            except OSError:
                pass
        self._scan()

    def linked(self):
        return self._rx is not None
