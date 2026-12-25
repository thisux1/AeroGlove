"""Drone settings."""

# Must match the glove. "espnow" needs pyDrone v1.1 firmware; "ble" works on any pyDrone.
LINK = "espnow"

BLE_NAME = "pyDrone"
WIFI_CHANNEL = 1
# Only obey this glove. None = obey the first one heard after boot.
GLOVE_MAC = None

# pyDrone flight modes. 0: "forward" is where the nose pointed at take-off.
# 1: "forward" is where the nose points now.
FLIGHT_MODE = 0
TAKEOFF_CM = 80

# Volts in flight. 01Studio calls anything below 3.1 V a low battery.
BATTERY_WARN_V = 3.3  # tells the glove; on the ground, too little to take off
BATTERY_LAND_V = 3.1  # lands, and does not take off again until the battery is changed

HOLD_AFTER_MS = 200  # silence before the sticks go to neutral (hover)
LAND_AFTER_MS = 1000  # silence before landing
