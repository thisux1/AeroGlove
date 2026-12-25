"""The drone's board alone, with nothing but bytes going in and out of its UART service."""

import context  # noqa: F401
import fakehw
import quad
from world import Rng


class BleDrone:
    def __init__(self, seed=1):
        self.hw = fakehw.Hardware(Rng(seed), quad.DRONE)
        self.craft = None
        self.hw.clock.on_advance = self._advance
        fw = self.hw.load()
        fw.drone_config.LINK = "ble"
        self.turn = fw.receiver.turn
        self.receiver, self.link = fw.receiver.build()
        self.craft = self.receiver.craft
        self.heard = []
        self._central = self.hw.modules["bluetooth"].BLE()
        self._central.irq(self._irq)
        self.connect()

    def _irq(self, event, data):
        if event == 5:
            self._central.gap_scan(None)
            self._central.gap_connect(0, b"drone1")
        elif event == 18:
            self.heard.append(bytes(data[2]))

    def _advance(self, us):
        if self.craft:
            self.craft.advance(us)
        self.hw.air.ble_poll()

    def connect(self):
        self._central.gap_scan(0)
        self.run(0.1)

    def disconnect(self):
        self.hw.air.ble_drop()

    def write(self, packet):
        self._central.gattc_write(0, 11, packet)

    def run(self, seconds):
        for _ in range(round(seconds * 100)):
            self.hw.clock.advance(10000)
            self.turn(self.receiver, self.link, 0)
