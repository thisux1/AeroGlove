"""Drone settings."""

# Must match the glove. "espnow" needs pyDrone v1.1 firmware; "ble" works on any pyDrone.
LINK = "espnow"

BLE_NAME = "pyDrone"
WIFI_CHANNEL = 1
# Only obey this glove. None = obey the first one heard after boot.
GLOVE_MAC = None

# pyDrone flight modes. 0: "forward" is where the nose pointed at take-off.
# 1: "forward" is where the nose points now.
FLIGHT_MODE = 1
# Leaning forward and sideways at once makes a curve, as on a bicycle: percent of yaw for each
# percent of sideways stick. Sideways alone still slides. 0 leaves turning to the wrist. Only in
# flight mode 1: in the other one the nose would turn and the flight would not.
LEAN_TURN = 0.8
# Percent of forward stick where the curve begins and where it is complete. No hand slides
# sideways without leaning a few degrees forward too.
LEAN_TURN_FROM, LEAN_TURN_FULL = 8, 22
TAKEOFF_CM = 80

# Volts in flight. 01Studio calls anything below 3.1 V a low battery.
BATTERY_WARN_V = 3.3  # tells the glove; on the ground, too little to take off
BATTERY_LAND_V = 3.1  # lands, and does not take off again until the battery is changed

HOLD_AFTER_MS = 200  # silence before the sticks go to neutral (hover)
LAND_AFTER_MS = 1000  # silence before landing

# Obstacle brake: needs a VL53L1X on the nose, on the expansion header. It only sees what is
# ahead, so it needs FLIGHT_MODE = 1. The gains come from the simulator: try it by hand,
# without propellers, before trusting it.
OBSTACLE_BRAKE = False
BRAKE_SDA_PIN = 1
BRAKE_SCL_PIN = 6
BRAKE_SENSOR_UP_DEG = 15  # mounted looking up a little, or the floor is in the way when leaning
BRAKE_STOP_CM = 80
BRAKE_COAST_S = 2.0  # how long it glides on after levelling out; higher is slower and safer
BRAKE_LEAN_BACK = 60  # strongest backward stick it may use to stop, in percent
