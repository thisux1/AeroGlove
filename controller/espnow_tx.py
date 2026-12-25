"""ESP-NOW transmitter: one 14-byte frame per control tick."""

import espnow
import network

from protocol import FRAME_LEN, pack_frame


class EspNowTx:
    period_ms = 10

    def __init__(self, peer, channel):
        sta = network.WLAN(network.STA_IF)
        sta.active(True)
        sta.disconnect()  # an access point would move the radio to its own channel
        sta.config(channel=channel, pm=network.WLAN.PM_NONE)
        self._now = espnow.ESPNow()
        self._now.active(True)
        self._now.add_peer(peer)
        self._peer = peer
        self._buf = bytearray(FRAME_LEN)
        self._seq = 0
        self._delivered = 0
        self._linked = False
        self._polls = 0

    def send(self, cmd, temp_c):
        pack_frame(self._buf, self._seq, cmd, temp_c)
        self._seq = (self._seq + 1) & 0xFFFF
        try:
            # Do not wait for the acknowledgement: a missing drone must not stall the loop.
            self._now.send(self._peer, self._buf, False)
        except OSError:
            pass  # transmit buffer full; the next frame is 10 ms away
        self._polls += 1
        if self._polls % 25 == 0:
            stats = self._now.stats()
            delivered = stats[1] - stats[2]  # responses minus failures
            self._linked = delivered > self._delivered
            self._delivered = delivered

    def linked(self):
        """True when the drone acknowledged something in the last 250 ms (always, on broadcast)."""
        return self._linked
