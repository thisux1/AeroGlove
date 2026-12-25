import unittest

import context  # noqa: F401
import protocol as p


def stock_decode(text):
    """Copied from 01Studio's examples/Bluetooth_Control/pyDrone/main.py."""
    control_data = [None] * 4
    for i in range(4):
        if 100 < text[i + 1] < 155:
            control_data[i] = 0
        elif text[i + 1] <= 100:
            control_data[i] = text[i + 1] - 100
        else:
            control_data[i] = text[i + 1] - 155
    return control_data


class Frame(unittest.TestCase):
    def frame(self, **kw):
        return p.pack_frame(bytearray(14), 513, p.Command(**kw), 27.4)

    def test_layout_is_fixed(self):
        frame = self.frame(rol=100, pit=-100, yaw=20, thr=0, action=p.ACTION_LAND)
        self.assertEqual(frame[:13].hex(), "0201" "05dc" "07d0" "03e8" "0640" "02a2" "12")

    def test_round_trip(self):
        for value in range(-100, 101):
            cmd = p.unpack_frame(self.frame(rol=value, pit=-value, yaw=value, thr=-value, action=p.ACTION_STOP))
            self.assertEqual((cmd.rol, cmd.pit, cmd.yaw, cmd.thr), (value, -value, value, -value))
            self.assertEqual((cmd.seq, cmd.action), (513, p.ACTION_STOP))
            self.assertAlmostEqual(cmd.temp_c, 27.4)

    def test_foreign_and_damaged_packets_are_refused(self):
        good = self.frame(rol=50)
        for bad in (None, b"", b"abc", bytes(14), bytes(good[:13]), bytes(good) + b"\0"):
            self.assertIsNone(p.unpack_frame(bad))
        for i in range(14):
            for bit in range(8):
                damaged = bytearray(good)
                damaged[i] ^= 1 << bit
                self.assertIsNone(p.unpack_frame(damaged))

    def test_sequence_wraps(self):
        self.assertTrue(p.seq_is_newer(0, 65535))
        self.assertFalse(p.seq_is_newer(7, 7))
        self.assertFalse(p.seq_is_newer(6, 7))


class Stock(unittest.TestCase):
    def test_factory_firmware_reads_what_we_meant(self):
        for value in range(-100, 101):
            packet = p.pack_stock(p.Command(value, -value, value, -value))
            self.assertEqual(stock_decode(packet), [value, -value, value, -value])

    def test_level_hand_is_neutral(self):
        # The previous client sent a Dabble packet, which decodes to [-99, -98, -99, -98].
        self.assertEqual(stock_decode(p.pack_stock(p.Command())), [0, 0, 0, 0])

    def test_buttons(self):
        for action, button in ((p.ACTION_TAKEOFF, 24), (p.ACTION_LAND, 72), (p.ACTION_STOP, 136)):
            packet = p.pack_stock(p.Command(action=action))
            self.assertEqual(packet[5], button)
            self.assertEqual(p.unpack_stock(packet).action, action)

    def test_unpack_mirrors_factory_decoder(self):
        for byte in range(256):
            packet = bytes((0, byte, byte, byte, byte, 0, 0, 0))
            cmd = p.unpack_stock(packet)
            self.assertEqual([cmd.rol, cmd.pit, cmd.yaw, cmd.thr], stock_decode(packet))
        self.assertIsNone(p.unpack_stock(b"\xff\x01\x02\x01\x02\x00\x80\x80"))


if __name__ == "__main__":
    unittest.main()
