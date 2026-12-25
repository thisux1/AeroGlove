"""ESP-NOW receiver: returns the newest valid frame, never blocks past its timeout."""

import espnow
import network

from protocol import unpack_frame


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
