"""
Fake ESP32 hardware: just enough of machine, time, network, espnow, bluetooth and
drone for the firmware to run unmodified on a computer or in the browser.

The fakes sit at the lowest level available. Sensors are register maps behind I2C, so
the real drivers run. Anything the real modules do not offer raises AttributeError,
because a fake that accepts everything would hide exactly the bugs we look for.
"""

import struct
import sys


class Module:
    def __init__(self, **attrs):
        for name in attrs:
            setattr(self, name, attrs[name])


class Clock:
    """Virtual time. Sleeping advances it and lets `on_advance` move the world."""

    def __init__(self):
        self.us = 0
        self.on_advance = None

    def advance(self, us):
        self.us += us
        if self.on_advance:
            self.on_advance(us)

    def module(self):
        # 30-bit wrap-around, like the ESP32 port, so tick arithmetic bugs show up.
        mask = (1 << 30) - 1
        half = 1 << 29
        return Module(
            ticks_us=lambda: self.us & mask,
            ticks_ms=lambda: self.us // 1000 & mask,
            ticks_diff=lambda a, b: ((a - b + half) & mask) - half,
            ticks_add=lambda a, b: (a + b) & mask,
            sleep_us=self.advance,
            sleep_ms=lambda ms: self.advance(ms * 1000),
        )


class MpuRegisters:
    """MPU-9250 register map. Set `accel` (g) and `gyro` (rad/s) to move the sensor."""

    def __init__(self, chip_id=0x71):
        self.regs = {0x75: chip_id, 0x6B: 0x40, 0x1B: 0, 0x1C: 0}  # powers up asleep
        self.accel = (0.0, 0.0, 1.0)
        self.gyro = (0.0, 0.0, 0.0)

    def write(self, reg, data):
        for i, byte in enumerate(data):
            self.regs[reg + i] = byte

    def read(self, reg, n):
        if reg != 0x3B:
            return bytes([self.regs.get(reg + i, 0) for i in range(n)])
        if self.regs[0x6B] & 0x40:
            return bytes(n)
        accel_lsb = 32768 / (2 << (self.regs[0x1C] >> 3 & 3))
        gyro_lsb = 32768 / (250 << (self.regs[0x1B] >> 3 & 3)) * 57.29577951
        words = [_s16(a * accel_lsb) for a in self.accel] + [0] + [_s16(g * gyro_lsb) for g in self.gyro]
        return struct.pack(">hhhhhhh", *words)[:n]


class BmpRegisters:
    """BMP280 loaded with the worked example of the Bosch datasheet: 25.08 degC, 100653 Pa."""

    CALIBRATION = (27504, 26435, -1000, 36477, -10685, 3024, 2855, 140, -7, 15500, -14600, 6000)
    ADC_T = 519888
    ADC_P = 415148

    def write(self, reg, data):
        pass

    def read(self, reg, n):
        if reg == 0xD0:
            return b"\x58"
        if reg == 0x88:
            return struct.pack("<HhhHhhhhhhhh", *self.CALIBRATION)[:n]
        if reg == 0xF7:
            p, t = self.ADC_P, self.ADC_T
            return bytes((p >> 12, p >> 4 & 255, p << 4 & 255, t >> 12, t >> 4 & 255, t << 4 & 255))
        return bytes(n)


class TofRegisters:
    """VL53L1X. `see()` returns the metres ahead when a reading starts."""

    PLL = 0x0286

    def __init__(self, clock, rng):
        self.regs = {0xE5: 1, 0x10F: 0xEA, 0x110: 0xCC, 0xDE: self.PLL >> 8, 0xDF: self.PLL & 255}
        self.see = lambda: 1e9
        self.dead = False
        self._clock = clock
        self._rng = rng
        self._due_us = None
        self._result = None

    def _word(self, reg, n):
        value = 0
        for i in range(n):
            value = value << 8 | self.regs.get(reg + i, 0)
        return value

    def write(self, reg, data):
        for i, byte in enumerate(data):
            self.regs[reg + i] = byte
        if reg <= 0x87 < reg + len(data):
            self._due_us = self._clock.us + self._period_us() if self.regs[0x87] == 0x40 else None
            self._result = None
        elif reg == 0x86:
            self._result = None

    def _period_us(self):
        return round(self._word(0x6C, 4) / (self.PLL * 1.075) * 1000)

    def _measure(self):
        if self._due_us is None or self._clock.us < self._due_us or self.dead:
            return
        # Free-running: readings nobody fetched in time are replaced by the newest one.
        period = max(1000, self._period_us())
        self._due_us += ((self._clock.us - self._due_us) // period + 1) * period
        mm = round(self.see() * 1000 + (self._rng() - 0.5) * 20)
        self._result = (4, 0) if mm > 3600 else (8, 0) if mm < 40 else (9, mm)

    def read(self, reg, n):
        self._measure()
        if reg == 0x31:
            return bytes((2 | (self._result is not None),))
        if reg == 0x89:
            status, mm = self._result or (0, 0)
            return (bytes((status,)) + bytes(12) + bytes((mm >> 8, mm & 255)) + bytes(2))[:n]
        return bytes([self.regs.get(reg + i, 0) for i in range(n)])


def _s16(value):
    return max(-32768, min(32767, round(value)))


class I2CBus:
    def __init__(self, devices):
        self.devices = devices  # {address: register map}
        self.broken = False

    def _device(self, addr, addrsize=8):
        if self.broken or addr not in self.devices:
            raise OSError(19)  # ENODEV, what the ESP32 reports for a missing ACK
        if addrsize != (16 if addr == 0x29 else 8):
            raise ValueError("this chip does not have %d-bit registers" % addrsize)
        return self.devices[addr]

    def scan(self):
        return [] if self.broken else sorted(self.devices)

    def readfrom_mem(self, addr, reg, n, addrsize=8):
        return self._device(addr, addrsize).read(reg, n)

    def readfrom_mem_into(self, addr, reg, buf):
        buf[:] = self._device(addr).read(reg, len(buf))

    def writeto_mem(self, addr, reg, data, addrsize=8):
        self._device(addr, addrsize).write(reg, data)


class Pins:
    """GPIO levels by pin number. Inputs idle high, as with a pull-up."""

    def __init__(self):
        self.levels = {}
        pins = self

        class Pin:
            IN = 0
            OUT = 1
            PULL_UP = 2

            def __init__(self, number, mode=0, pull=None):
                self.number = number

            def value(self, level=None):
                if level is None:
                    return pins.levels.get(self.number, 1)
                pins.levels[self.number] = 1 if level else 0

        self.Pin = Pin


class Air:
    """The 2.4 GHz band shared by every fake radio: loss and outages are set here."""

    BROADCAST = b"\xff" * 6

    def __init__(self, clock, rng):
        self.clock = clock
        self.rng = rng
        self.loss = 0.0
        self.cut = False
        self.radios = []
        self.last_packet = b""  # from the glove
        self.last_report = b""  # from the drone
        self.drone_radio = None
        self.sent = 0
        self.lost = 0

    def delivers(self):
        self.sent += 1
        if self.cut or self.rng() < self.loss:
            self.lost += 1
            return False
        return True

    def espnow_module(self):
        air = self

        class ESPNow:
            def __init__(self):
                self.mac = b"\x02aero" + bytes((len(air.radios),))
                self._peers = []
                self._queue = []
                self._stats = [0, 0, 0, 0, 0]
                self._on = False

            def active(self, on=None):
                if on is not None:
                    self._on = on
                    if on and self not in air.radios:
                        air.radios.append(self)
                return self._on

            def add_peer(self, mac):
                if len(mac) != 6:
                    raise ValueError("ESPNow: bytes or bytearray wrong length")
                if mac in self._peers:
                    raise OSError(-12395, "ESP_ERR_ESPNOW_EXIST")
                self._peers.append(mac)

            def send(self, mac, msg, sync=True):
                if mac not in self._peers:
                    raise OSError(-12393, "ESP_ERR_ESPNOW_NOT_FOUND")
                msg = bytes(msg)
                if self is air.drone_radio:
                    air.last_report = msg
                else:
                    air.last_packet = msg
                targets = [r for r in air.radios if r is not self and (mac == air.BROADCAST or r.mac == mac)]
                ok = air.delivers() and bool(targets)
                if ok:
                    for radio in targets:
                        radio._receive(self.mac, msg)
                self._stats[0] += 1
                self._stats[1] += 1
                if not ok and mac != air.BROADCAST:
                    self._stats[2] += 1
                return ok or not sync

            def _receive(self, mac, msg):
                if len(self._queue) >= 12:
                    self._stats[4] += 1
                else:
                    self._queue.append((mac, msg))
                    self._stats[3] += 1

            def recv(self, timeout_ms=None):
                # The documented default really is 300 s, and it really does block.
                waited = 0
                limit = 300000 if timeout_ms is None else timeout_ms
                while not self._queue:
                    if waited >= limit:
                        return None, None
                    air.clock.advance(1000)
                    waited += 1
                return self._queue.pop(0)

            def stats(self):
                return tuple(self._stats)

        return Module(ESPNow=ESPNow)

    def network_module(self):
        air = self

        class WLAN:
            PM_NONE = 0

            def __init__(self, interface):
                self._on = False

            def active(self, on=None):
                if on is not None:
                    self._on = on
                return self._on

            def disconnect(self):
                pass

            def config(self, name=None, channel=None, pm=None):
                if name == "mac":
                    return air.radios[-1].mac

        return Module(WLAN=WLAN, STA_IF=0)

    def bluetooth_module(self):
        """One central and one peripheral, with the event order MicroPython documents."""
        air = self
        state = Module(central=None, peripheral=None, connected=False)

        class UUID:
            def __init__(self, text):
                self.text = text.text if isinstance(text, UUID) else text.upper()

            def __eq__(self, other):
                return isinstance(other, UUID) and self.text == other.text

            def __hash__(self):
                return hash(self.text)

            def __iter__(self):  # bytes(uuid) is the little-endian wire format
                digits = self.text.replace("-", "")
                return iter([int(digits[i:i + 2], 16) for i in range(30, -2, -2)])

        class BLE:
            def __init__(self):
                self._irq = None
                self._events = []
                self._scanning = False
                self._payload = None
                self._value = b""

            def active(self, on=None):
                return True

            def irq(self, handler):
                self._irq = handler

            # Peripheral side
            def gatts_register_services(self, services):
                state.peripheral = self
                return (tuple(range(10, 10 + len(services[0][1]))),)

            def gap_advertise(self, interval_us, adv_data=None):
                self._payload = bytes(adv_data)

            def gatts_read(self, handle):
                return self._value

            def gatts_notify(self, conn, handle, data):
                if not state.connected:
                    raise OSError(107)  # ENOTCONN
                air.last_report = bytes(data)[:20]  # what fits without negotiating a larger MTU
                if air.delivers():
                    state.central._events.append((18, (conn, handle, memoryview(air.last_report))))

            # Central side
            def gap_scan(self, duration_ms, interval_us=0, window_us=0):
                state.central = self
                if duration_ms is None:
                    self._scanning = False
                    self._events.append((6, ()))
                else:
                    self._scanning = True

            def gap_connect(self, addr_type, addr):
                state.connected = True
                state.peripheral._payload = None
                state.peripheral._events.append((1, (0, 0, b"glove1")))
                self._events.append((7, (0, addr_type, addr)))

            def gap_disconnect(self, conn):
                air.ble_drop()

            def gattc_discover_services(self, conn):
                self._events.append((9, (conn, 9, 20, UUID("6E400001-B5A3-F393-E0A9-E50E24DCCA9E"))))
                self._events.append((10, (conn, 0)))

            def gattc_discover_characteristics(self, conn, start, end):
                self._events.append((11, (conn, 9, 10, 18, UUID("6E400003-B5A3-F393-E0A9-E50E24DCCA9E"))))
                self._events.append((11, (conn, 10, 11, 12, UUID("6E400002-B5A3-F393-E0A9-E50E24DCCA9E"))))
                self._events.append((12, (conn, 0)))

            def gattc_write(self, conn, handle, data, mode=0):
                if not state.connected:
                    raise OSError(107)  # ENOTCONN
                air.last_packet = bytes(data)
                if air.delivers():
                    state.peripheral._value = bytes(data)
                    state.peripheral._events.append((3, (0, handle)))

        def drop():
            if state.connected:
                state.connected = False
                state.central._events.append((8, (0, 0, b"drone1")))
                state.peripheral._events.append((2, (0, 0, b"glove1")))

        def poll():
            """Deliver pending events. One per call and side, like a real event queue."""
            c, p = state.central, state.peripheral
            if c and p and c._scanning and p._payload and not air.cut:
                c._events.append((5, (0, b"drone1", 0, -50, p._payload)))
            for ble in (c, p):
                if ble and ble._events and ble._irq:
                    event, data = ble._events.pop(0)
                    ble._irq(event, data)

        self.ble_drop = drop
        self.ble_poll = poll
        return Module(
            BLE=BLE, UUID=UUID,
            FLAG_READ=2, FLAG_WRITE_NO_RESPONSE=4, FLAG_WRITE=8, FLAG_NOTIFY=16,
        )


class Hardware:
    """One complete set of fakes, plus the loader that gives them to the firmware."""

    FIRMWARE = (
        "protocol", "glove_config", "gestures", "flight_log", "imu_madgwick", "mpu925x", "bmp280_min", "gy91",
        "espnow_tx", "ble_nus_client", "glove",
        "drone_config", "battery", "brake", "vl53l1x", "espnow_rx", "ble_nus_server", "receiver",
    )

    def __init__(self, rng, drone_class=None):
        self.clock = Clock()
        self.mpu = MpuRegisters()
        self.bmp = BmpRegisters()
        self.i2c = I2CBus({0x68: self.mpu, 0x76: self.bmp})
        self.tof = TofRegisters(self.clock, rng)
        self.nose = I2CBus({0x29: self.tof})  # the drone's expansion header
        self.pins = Pins()
        self.air = Air(self.clock, rng)
        self.modules = {
            "time": self.clock.module(),
            "machine": Module(
                Pin=self.pins.Pin,
                I2C=lambda bus, sda, scl, freq: self.i2c,
                SoftI2C=lambda scl, sda, freq: self.nose),
            "network": self.air.network_module(),
            "espnow": self.air.espnow_module(),
            "bluetooth": self.air.bluetooth_module(),
            "drone": Module(DRONE=drone_class),
        }

    def load(self):
        """Import a fresh copy of the firmware on top of these fakes."""
        saved = {}
        for name in self.modules:
            saved[name] = sys.modules.get(name)
            sys.modules[name] = self.modules[name]
        for name in self.FIRMWARE:
            if name in sys.modules:
                del sys.modules[name]
        firmware = Module()
        try:
            for name in self.FIRMWARE:
                setattr(firmware, name, __import__(name))
        finally:
            # `machine` and friends stay: the firmware imports some of them late.
            if saved["time"] is None:
                del sys.modules["time"]
            else:
                sys.modules["time"] = saved["time"]
        return firmware
