"""Glove settings. This is the only file you should need to edit."""

# "espnow": needs MicroPython 1.21+ on both boards (on the drone, pyDrone v1.1 firmware).
# "ble": works with every pyDrone, v1.0 boards included.
LINK = "espnow"

BLE_NAME = "pyDrone"
# The drone prints its MAC on boot. Broadcast works for a first test, but it has
# no acknowledgements or retries, so set the real address before flying.
DRONE_MAC = b"\xff\xff\xff\xff\xff\xff"
WIFI_CHANNEL = 1  # must match drone_config.py

SDA_PIN = 8
SCL_PIN = 9
# Optional buttons to GND. Unconnected pins read as "not pressed".
UP_PIN = 1
DOWN_PIN = 2
ACTION_PIN = 3
LED_PIN = None  # solid = drone is answering, blinking = no link
# High when the drone needs attention, such as a low battery: an LED, a buzzer or a
# vibration motor. A motor draws more than a pin can give, so put a transistor in between.
ALERT_PIN = None

# Which sensor axis points to (fingers, left, up). Check it with imu_monitor.py.
# The first AeroGlove prototype had the module rotated: ("-y", "+x", "+z").
MOUNT = ("+x", "+y", "+z")

RATE_HZ = 100
BETA = 0.08
TILT_FULL_SCALE_DEG = 30.0
YAW_FULL_SCALE_DPS = 90.0
DEADBAND = 0.05
YAW_DEADBAND = 0.10
EXPO = 0.3
CLIMB_PERCENT = 60

# Quick upward flick with a level hand = take off / land, as in the first prototype.
FLICK_ENABLED = True
FLICK_G = 0.8

# Every flight is written to flight-NNN.log a few seconds after landing, the last five are
# kept, and flight_report.py explains them. Uses 135 bytes of memory per second; 0 turns it off.
LOG_SECONDS = 400
