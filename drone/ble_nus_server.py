"""
BLE receiver: Nordic UART service that takes stock pyController packets.

Same name, service and packets as the factory pyDrone example, plus the failsafe
that example does not have.
"""

import bluetooth
import time

from protocol import unpack_stock

_IRQ_CENTRAL_CONNECT = 1
_IRQ_CENTRAL_DISCONNECT = 2
_IRQ_GATTS_WRITE = 3

_NUS = bluetooth.UUID("6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
_NUS_RX = bluetooth.UUID("6E400002-B5A3-F393-E0A9-E50E24DCCA9E")
_NUS_TX = bluetooth.UUID("6E400003-B5A3-F393-E0A9-E50E24DCCA9E")
_SERVICE = (_NUS, (
    (_NUS_TX, bluetooth.FLAG_READ | bluetooth.FLAG_NOTIFY),
    (_NUS_RX, bluetooth.FLAG_WRITE | bluetooth.FLAG_WRITE_NO_RESPONSE),
))


def adv_payload(name):
    """Flags, complete local name and the UART service, as in the factory example."""
    payload = bytearray()
    for kind, value in ((0x01, b"\x06"), (0x09, name.encode()), (0x07, bytes(_NUS))):
        payload += bytes((len(value) + 1, kind)) + value
    if len(payload) > 31:
        raise ValueError("BLE_NAME is too long: 8 bytes at most")
    return payload


class BleRx:
    def __init__(self, name):
        self._packet = None
        self._payload = adv_payload(name)
        self._ble = bluetooth.BLE()
        self._ble.active(True)
        self._ble.irq(self._irq)
        ((_, self._rx),) = self._ble.gatts_register_services((_SERVICE,))
        self._advertise()

    def _advertise(self):
        self._ble.gap_advertise(100000, adv_data=self._payload)

    def _irq(self, event, data):
        if event == _IRQ_GATTS_WRITE:
            if data[1] == self._rx:
                self._packet = self._ble.gatts_read(self._rx)
        elif event == _IRQ_CENTRAL_CONNECT:
            print("glove connected")
        elif event == _IRQ_CENTRAL_DISCONNECT:
            print("glove disconnected")
            self._advertise()

    def recv(self, timeout_ms):
        """Return the newest Command, or None after `timeout_ms` without one."""
        start = time.ticks_ms()
        while self._packet is None:
            if time.ticks_diff(time.ticks_ms(), start) >= timeout_ms:
                return None
            time.sleep_ms(2)
        packet, self._packet = self._packet, None
        return unpack_stock(packet)
