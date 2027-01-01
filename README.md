<div align="center">
  <img src="./docs/banner.svg?v=3" alt="AeroGlove" width="100%"/>
</div>

> 🇧🇷 [Versão em Português](docs/README.pt-BR.md)

AeroGlove is a glove that flies a small quadcopter. An ESP32-S3 on the back of the hand
reads an IMU, works out how the hand is tilted and radios flight commands to a
[pyDrone](https://github.com/01studio-lab/pyDrone). Tilt the hand and the drone goes that
way; flick it upwards and the drone takes off or lands. Both ends run MicroPython.

<p align="left">
  <a href="https://github.com/thisux1/AeroGlove/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/thisux1/AeroGlove/ci.yml?branch=main&style=flat-square&label=tests&labelColor=030712" alt="Tests on the main branch" /></a>
  <img src="https://img.shields.io/badge/MicroPython-1.18_|_1.21+-black?style=flat-square&logo=micropython&logoColor=38BDF8&labelColor=030712" alt="MicroPython 1.18 for BLE, 1.21 or newer for ESP-NOW" />
  <img src="https://img.shields.io/badge/ESP32--S3-glove-black?style=flat-square&logo=espressif&logoColor=white&labelColor=030712" alt="ESP32-S3" />
  <img src="https://img.shields.io/badge/IMU-GY--91-black?style=flat-square&labelColor=030712" alt="GY-91 IMU" />
  <img src="https://img.shields.io/badge/radio-ESP--NOW_|_BLE-black?style=flat-square&logo=bluetooth&logoColor=0082FC&labelColor=030712" alt="ESP-NOW or BLE" />
  <img src="https://img.shields.io/badge/license-MIT-black?style=flat-square&labelColor=030712" alt="MIT license" />
</p>

> **Status:** this version of the firmware is tested in simulation and on the MicroPython
> 1.18 and 1.29 interpreters. It has not flown on real hardware yet, and neither the distance
> sensor nor the phone's Bluetooth has met a real one. Do the [bench test](#-bench_test) with
> the propellers off, then the [first flight](docs/first-flight.md).

---

### ❯ simulator

<div align="center">
  <img src="./docs/simulator.webp?v=7" alt="Immersive mode: a small drone flies through hoops over a city, steered by tilting a phone" width="100%"/>
</div>

Fly without the hardware, on a phone or a computer: **<https://aeroglove.pages.dev>**. The page
runs this repository's own `.py` files, glove and receiver, on MicroPython compiled to
WebAssembly.

**The phone is the glove.** On the computer, *Fly with the phone* shows a code. Scan it, and
tilting the phone steers the drone on the big screen. Best with both on the same Wi-Fi, where
they talk directly to each other.

**Or the phone is everything**, in immersive mode. Either way its accelerometer and gyroscope
are written into the registers of the simulated MPU-9250, and the firmware does the rest:
calibration, Madgwick filter, gestures. Tilt to fly, jerk it upwards to take off. Leaning
forward and sideways makes a curve; swiping turns on the spot.

There are two places to fly, each with its own hoops and best lap:

- **The city.** Up the avenue, across town to the river, under the bridge and home over the
  houses. Walls, roofs, water and bridges are solid. It is a 1:8 model, so the same small drone,
  with the same physics, crosses it in a minute.
- **The attic.** A room in real size, to train for the real drone.

Fly the hoops, see at each one how far ahead or behind your best lap you are, and go again.
In the city a crash costs time, not the lap: the drone comes back at the last hoop while the
clock runs on. In the attic it ends the flight, as it would with the real one.

To try your own changes on the phone:

```bash
python sim/serve.py            # prints an address and a QR code for the phone
```

Browsers only open the motion sensors over HTTPS, so each run makes a self-signed
certificate and the phone warns about it: go on to the site. Phone and computer have to be on
the same Wi-Fi. It needs the `openssl` command; the QR code needs `qrencode`.

On the computer, `python -m http.server` is enough: open <http://localhost:8000/sim/>.

| Keys | |
| :--- | :--- |
| `W` `A` `S` `D`, or drag the hand | Tilt |
| `Q` `E` | Turn |
| `R` `F` | Climb, descend |
| `Space` | Take off, land. Hold 1 s to cut the motors |
| `G` | Flick |
| `C` | Camera behind or on board, in immersive mode |

<div align="center">
  <img src="./docs/simulator-panel.webp?v=7" alt="The desktop page: flight view, hand controls and a panel that follows the signal from hand to radio to drone" width="100%"/>
</div>

The side panel follows the signal from hand to radio to drone. Break it anywhere: unplug the
sensor, lose packets, cut the link, and watch the failsafe. Drain the battery, or fly at
the window of the attic with and without the obstacle brake.

For the terminal, with no browser and no dependencies: `python sim/fly.py`.

The drone's physics and its PID are ours, not 01Studio's. They are good for checking logic
and directions, not for predicting how a real pyDrone handles.

---

### ❯ gestures

| Hand | Drone |
| :--- | :--- |
| Tilt forward, back, left, right | Moves that way. Full speed at 30° |
| Turn the wrist | Turns while the wrist is turning |
| Quick flick up, hand level | Takes off, or lands if flying |
| Action button, tap | Takes off, or lands if flying |
| Action button, hold 1 s | **Cuts the motors at once** |
| Up / down buttons | Climbs / descends while held |

The buttons are optional, but without them there is no emergency stop and no height
control. If the flick gets in your way, set `FLICK_ENABLED = False`.

---

### ❯ signal_chain

<div align="center">
  <img src="./docs/architecture.svg?v=4" alt="Sensor, Madgwick filter, radio, receiver, pyDrone" width="100%"/>
</div>

1. **Read.** One 14-byte I2C burst per tick gives acceleration and rotation rate.
2. **Fuse.** A Madgwick filter (β = 0.08) turns them into roll and pitch, 100 times per
   second. Samples taken while the hand is accelerating are not used as gravity.
3. **Shape.** A deadband hides tremor and an expo curve softens the centre. Yaw is the
   rotation rate around the vertical, so it cannot drift.
4. **Send.** ESP-NOW at 100 Hz or BLE at 20 Hz.
5. **Fly.** The receiver checks each packet and calls `drone.DRONE.control()`. The
   attitude and height PID loops run inside the pyDrone firmware.

**If the glove goes quiet:** after 0.2 s the sticks go to neutral and the drone hovers;
after 1 s it lands. It never takes off again by itself. A glove with a broken sensor stops
transmitting on purpose, so the same thing happens; only its action button keeps working, to
land or cut the motors. After such a landing the glove still believes it is flying: the first
tap only confirms the landing, the second takes off. The same happens after a tap to take off
while the drone is still coming down, which the drone ignores: above 15 cm, for up to 10 s.

**The drone answers** five times per second with its battery, height and state. Below 3.3 V in
flight it warns the glove; below 3.1 V for 2.5 s it lands, and does not take off again until
the battery is changed. On the ground, 3.3 V is already too little to take off. Give the glove
an LED, a buzzer or a vibration motor on `ALERT_PIN` and you will feel it: two short pulses for
a low battery, fast ones when it is landing because of it, a purr while the obstacle brake is
working.

---

### ❯ hardware

| Part | Used for |
| :--- | :--- |
| ESP32-S3 board (or ESP32) | Glove computer |
| GY-91 module (MPU-9250 or MPU-6500, plus BMP280) | Motion sensor |
| 3 push buttons, optional | Action, up, down |
| 3.7 V LiPo and a TP4056 charger with protection | Glove power |
| [pyDrone](https://github.com/01studio-lab/pyDrone) | Aircraft |
| LED, buzzer or vibration motor, optional | Alerts, on the glove |
| VL53L1X module, optional | Obstacle brake, on the drone |

| Glove pin | Connects to |
| :--- | :--- |
| 3.3 V, GND | GY-91 VCC, GND |
| GPIO 8 / GPIO 9 | GY-91 SDA / SCL |
| GPIO 1 / GPIO 2 / GPIO 3 | Up / down / action button, other side to GND |

Pins, link and sensitivity are in `controller/glove_config.py`. The default pins are for the
ESP32-S3. On a classic ESP32 choose others: there GPIO 8 and 9 belong to the flash memory, and
1 and 3 to the serial port.

**Pick the radio by your pyDrone:**

| pyDrone firmware | ESP-NOW | BLE |
| :--- | :---: | :---: |
| v1.0 (MicroPython 1.18) | no | yes |
| v1.1 (2026) | yes | yes |

Set the same `LINK` in `controller/glove_config.py` and `drone/drone_config.py`. The glove
itself needs MicroPython 1.21 or newer for ESP-NOW.

**Obstacle brake.** A VL53L1X laser sensor on the nose, looking 15° upwards, wired to the
pyDrone's expansion header:

| VL53L1X | pyDrone |
| :--- | :--- |
| VIN, GND | 3V3, GND |
| SDA / SCL | GPIO 1 / GPIO 6 |

Then set `OBSTACLE_BRAKE = True` and `FLIGHT_MODE = 1` in `drone/drone_config.py`. It limits
the forward stick by the distance and by how fast it shrinks, and leans back only to stop. In
the simulator it stops about 70 cm from the wall.

A leaning drone sees the floor before the wall, more so when it flies low, so the brake also
holds back the speed to what it can stop within sight. For that it trusts the drone's height,
which comes from the barometer: with a reading 30 cm too low, the worst simulated drone stopped
12 cm from the wall. It looks ahead only: not to the sides, not behind, and glass or black
surfaces may not answer. If the sensor dies in flight, the drone says so and flies forward
slowly. If it is missing at power-up, the drone does not fly.

---

### ❯ flash

```bash
pip install esptool mpremote
```

**1. MicroPython on the glove**, with the image for your board from
[micropython.org](https://micropython.org/download/). For an ESP32-S3:

```bash
esptool --chip esp32s3 erase-flash
esptool --chip esp32s3 write-flash 0 <firmware.bin>
```

Do not do this to the pyDrone: a standard MicroPython image does not have its flight
controller.

**2. The glove**

```bash
python flash.py glove            # add --port COM3 or --port /dev/ttyUSB0 if needed
```

**3. The drone.** This replaces the factory `main.py`, so keep a copy:

```bash
mpremote fs cp :main.py factory_main.py
python flash.py drone
```

With `LINK = "ble"` the glove also flies a pyDrone that still runs the factory Bluetooth
example. That example has **no failsafe**: nothing in it reacts to a lost link.

**4. Pair, for ESP-NOW.** The drone prints its MAC address on boot. Copy it to `DRONE_MAC`
in `controller/glove_config.py` and flash the glove again.

---

### ❯ calibrate

**Orientation, once.** With the glove already flashed, run the monitor and move the hand:

```bash
mpremote run controller/imu_monitor.py
```

Forward must give positive pitch, right must give positive roll, and a clockwise wrist
positive yaw. If not, change `MOUNT` in `controller/glove_config.py`.

**Accelerometer, once per sensor.** Cheap modules can be off by 0.2 g. This walks through
the six faces of the module and saves `accel_cal.json` on the board:

```bash
mpremote run controller/accel_calibrate.py
```

**Neutral pose, automatic.** At every power-up, hold the hand level and steady for one
second. Normal tremor is fine. That pose becomes the centre.

---

### ❯ bench_test

> **Propellers off** for all of this.

1. Power the drone on a flat surface and wait for `ready` on its serial port.
2. Power the glove with the hand level and still, until it prints `calibrated`.
3. Take off with a tap. The motors spin.
4. Tilt forward: the rear motors speed up. Tilt right: the left motors speed up.
5. Turn the wrist clockwise: the front right and rear left motors, or the other pair, change
   speed together. With the propellers on, the nose must turn clockwise.
6. Turn the glove off. After one second the drone prints `failsafe` and starts to land.
7. Take off again and hold the action button: the motors stop within one second.

The drone alone, with its battery, height and obstacle brake, and the motors off:

```bash
mpremote run drone/drone_monitor.py
```

Only then fit the propellers and follow the [first flight checklist](docs/first-flight.md).

---

### ❯ flight_report

The glove records every flight and saves it a few seconds after landing. Plug it in and ask:

```bash
python flight_report.py --fetch
```

```text
logs/flight-001.log: 22 s in the air, up to 0.80 m

  ok  battery  4.19 V at take-off, 3.90 V at the lowest in flight, 4.13 V at the end
  ok  height   10 s of hover from 0:02: 78 to 80 cm, spread 0 cm, drift +0 cm
  ok  link     the drone answered all the way
  ok  timing   slowest round of the glove 10 ms, at 0:00
  ok  roll     the drone reports leaning with the stick (+1.00)
  ok  pitch    the drone reports leaning with the stick (+0.90)
  --  event    braking for an obstacle once, from 0:16, 1.2 s in all
```

That one is simulated. The last five flights stay on the glove; `--csv` writes every sample.

---

### ❯ phone_as_glove

<div align="center">
  <img src="./docs/pilot.webp" alt="The pilot page in flight: battery and height on top, climb and descend on the left, land on the right, a spirit level in the middle" width="80%"/>
</div>

No glove yet? An Android phone with Chrome flies the real pyDrone over Bluetooth. The page runs
the glove firmware on the phone's own sensors.

1. Set `LINK = "ble"` in `drone/drone_config.py` and flash the drone.
2. Open <https://aeroglove.pages.dev/sim/pilot> on the phone.
3. Connect, hold the phone the way you want to fly, tap to take off.

It only takes off with this repository's program on the drone, because the factory one does not
land when it stops hearing the phone. A call, the lock button, another app or leaving the page
lands the drone. After the flight the page offers the log for `flight_report.py`.

To fly your own copy of the page, use a USB cable, because Chrome may refuse Bluetooth at the
address of `sim/serve.py`, whose certificate nobody signed: `python -m http.server`, `adb reverse tcp:8000 tcp:8000`, and open
<http://localhost:8000/sim/pilot.html> on the phone. iPhones have no Bluetooth in the browser.

---

### ❯ protocol

ESP-NOW frame, 14 bytes, big-endian. Positive is right, forward, clockwise and up.

| Bytes | Field |
| :--- | :--- |
| 0-1 | Sequence number |
| 2-9 | Throttle, roll, pitch, yaw: 1000 to 2000, neutral 1500 |
| 10-11 | Glove temperature, (°C + 40) × 10 |
| 12 | Version (high 4 bits), action (low 4 bits): 1 take off, 2 land, 3 stop |
| 13 | XOR checksum |

BLE uses the 8-byte packet of the 01Studio pyController over the Nordic UART service.

The answer has 20 bytes: the 18 that the factory example sends, so that its remote still reads
them, and two more.

| Bytes | Field |
| :--- | :--- |
| 0-17 | Nine values + 32768: roll, pitch, yaw (0.01°), four sticks, battery (10 mV), height (cm) |
| 18 | `0xA0` plus flags: 1 in the air, 2 battery low, 4 battery empty, 8 braking, 16 forward limited for lack of sight |
| 19 | Distance ahead in units of 2 cm, 0 when nothing is in sight |

ESP-NOW adds the version and a checksum. Everything is in `shared/protocol.py`.

---

### ❯ development

```bash
python -m unittest discover -s tests   # drivers, filter, gestures, protocol, whole flights
npm ci && npm test                     # the same firmware on real MicroPython
node tests/smoke.mjs                   # the first minute of the simulator, in the Chrome you have
```

The tests fake the hardware at the register level, so the real drivers run, and they use the
exact file list that `flash.py` copies.

<pre lang="text"><code>controller/     glove firmware
  glove_config.py     pins, link, sensitivity
  glove.py            main loop: sensor, commands, radio
  gestures.py         stick curve, flick, button logic, alerts
  flight_log.py       records each flight
  imu_madgwick.py     orientation filter
  gy91.py · mpu925x.py · bmp280_min.py     sensor drivers
  espnow_tx.py · ble_nus_client.py         radios
  imu_monitor.py · accel_calibrate.py      bench tools, run from the computer
drone/          receiver firmware, runs on the pyDrone
  drone_config.py     link, failsafe times, take-off height
  receiver.py         command checks and failsafe
  battery.py          when to warn and when to land
  brake.py · vl53l1x.py     obstacle brake and its sensor
  espnow_rx.py · ble_nus_server.py         radios
  drone_monitor.py    bench tool, runs from the computer
shared/         protocol.py, goes to both boards
sim/            simulator
  serve.py            opens it to a phone over HTTPS
  start.js · app.js · controls.js · panel.js · text.js      the page, its controls and its words
  firmware.js · files.js · browser.py       runs the .py files in the page
  phone.js · cockpit.js     phone as the glove, immersive mode
  glove.* · remote.js · link.js     phone as the glove of another screen
  pilot.* · bluetooth.js    page that flies a real drone
  scene.js · chase.js · governor.js     cameras, and how sharp the picture is
  model.js · sparks.js · sound.js       drone and glove, what is heard
  course.js · coach.js · save.js                   hoops and laps, hints, best lap
  attic.js · solids.js · interior.js · air.js      the attic and its light
  plan.js                   the city as data, for the picture and for the walls
  city.js · sky.js · grain.js       puts the city together, lights it and roughens it
  buildings.js · facade.js · streets.js · river.js · gardens.js      what it is built of
  trees.js · props.js · dressing.js      what stands in it
  traffic.js · traffic-view.js · people.js · birds.js · shade.js      what moves in it, and its shadows
  fakehw.py · quad.py · room.py · world.py      fake hardware, quadcopter, walls
  fly.py                    one flight in the terminal
pair/ · functions/     introduce the phone to the screen, on Cloudflare
tests/          CPython, MicroPython and browser tests
docs/           first flight checklist, Portuguese README
flash.py        copies the firmware to a board
flight_report.py     explains recorded flights
publish.py      puts the simulator on Cloudflare
tools/bake.mjs  works out the light of the attic, saved as sim/light.webp
tools/props.mjs packs the models of tools/props into sim/props.glb</code></pre>

The light of the attic is worked out ahead of time. After changing `sim/attic.js`,
`sim/solids.js` or `sim/course.js`, run `npm ci` once and `node tools/bake.mjs`, which needs
ImageMagick and takes a few minutes. `npm test` complains when the picture is of another room.

The lamps, boats and things on roofs are written in code too, one script each in `tools/props`,
for [Sculta](https://github.com/wrong-nebula/sculta); the vehicles are in
`tools/props/vehicles.py`. After changing one, run `SCULTA=path/to/sculta node tools/props.mjs`.

---

### ❯ references

- [pyDrone](https://github.com/01studio-lab/pyDrone), 01Studio: aircraft, flight controller
  and Bluetooth packet format
- Pictures, libraries, typeface and code by others, with their licences: [CREDITS.md](CREDITS.md)
- S. O. H. Madgwick (2010), *An efficient orientation filter for inertial and
  inertial/magnetic sensor arrays*

Built by **Thiago Araújo** ([@thisux1](https://github.com/thisux1)), released under the
[MIT License](LICENSE).
