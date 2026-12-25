"""ESP-NOW receiver: returns the newest valid frame, never blocks past its timeout."""

import espnow
import network

from protocol import pack_telemetry_frame, unpack_frame


class EspNowRx:
    def __init__(self, channel, glove_mac=None):
        sta = network.WLAN(network.STA_IF)
        sta.active(True)
        sta.disconnect()
        # With power saving on, the radio sleeps between beacons and drops frames.
        sta.config(channel=channel, pm=network.WLAN.PM_NONE)
        self._now = espnow.ESPNow()
        self._now.active(True)
        self._glove = glove_mac
        self._can_answer = False
        print("drone MAC (DRONE_MAC in glove_config.py):", sta.config("mac"))

    def recv(self, timeout_ms):
        """Return a Command or None. Without a timeout, recv() would block for five minutes."""
        newest = None
        mac, msg = self._now.recv(timeout_ms)
        while mac is not None:
            if self._glove is None or mac == self._glove:
                cmd = unpack_frame(msg)
                if cmd is not None:
                    if self._glove is None:
                        self._glove = bytes(mac)
                        print("bound to glove", self._glove)
                    newest = cmd
            mac, msg = self._now.recv(0)
        return newest

    def send(self, telemetry):
        """Answer the glove, if there is one. Never waits and never fails: flying comes first."""
        if self._glove is None:
            return
        try:
            if not self._can_answer:
                self._now.add_peer(self._glove)
                self._can_answer = True
            self._now.send(self._glove, pack_telemetry_frame(telemetry), False)
        except OSError:
            pass  # transmit buffer full; the next report is on its way
