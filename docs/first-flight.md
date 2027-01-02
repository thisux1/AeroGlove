# First flight

> 🇧🇷 [Versão em Português](primeiro-voo.pt-BR.md)

Nobody has flown this version yet. This list goes from what cannot hurt to what can, and each
step has to work before the next one. Stop at the first surprise.

**The way out, always:** hold the action button for one second. The motors stop and the drone
drops. From 80 cm that costs a propeller, which is cheaper than anything else.

## 1. On the table, propellers off

- [ ] `mpremote run drone/drone_monitor.py`. The battery reads about 4.2 V when full. Lift the
      drone by an arm's length: the height goes up by roughly that much.
- [ ] `mpremote run controller/imu_monitor.py`. Hand forward gives positive pitch, right gives
      positive roll, clockwise gives positive yaw. If not, fix `MOUNT`.
- [ ] The whole [bench test](../README.md#-bench_test).
- [ ] Switch the glove off with the motors running. After a second the drone starts to land: they
      slow down, then stop. Still at full speed after five seconds? Do not go on.
- [ ] Flying with the phone? With the motors running, lock its screen. The same must happen.

## 2. The place

- [ ] Three by three metres free, indoors, with no fan, air conditioning or open window. The
      drone holds its height with a barometer, and moving air fools it.
- [ ] It holds height, **not position**. It will drift sideways, and you bring it back.
- [ ] Nobody within reach, hair tied, eyes protected. A charged battery.

## 3. Thirty seconds of nothing

- [ ] Propellers on: each one in its place, by the marks of the 01Studio manual.
- [ ] Take off, keep the hand level, correct only the drift. Half a minute. Land.
- [ ] Wait five seconds before switching the glove off: that is when it saves the flight.
- [ ] `python flight_report.py --fetch`

| The report says | Do this |
| :--- | :--- |
| `height` with `!!` | Look for moving air first. Then put a piece of open foam over the drone's barometer: it stops wind and light |
| `link` with `!!` | Set the real `DRONE_MAC` instead of broadcast, and try another `WIFI_CHANNEL` on both boards |
| `timing` with `!!` | Shorten the wires of the GY-91; read errors cost time |
| `battery` with `!!` in the first minute | Old battery, or not fully charged |
| `roll` or `pitch` "against the stick" | It is only the sign of the drone's reading, unless the drone also went the wrong way: then fix `MOUNT` |

Compare the height it reports with what you saw. If it says 80 cm and the drone was wandering
between 50 cm and 1.10 m, believe your eyes.

## 4. One direction at a time

- [ ] Forward, back, right, left, a little of each, and back to level. It goes where the hand
      points, seen from behind the drone.
- [ ] Wrist clockwise: the nose turns clockwise. From now on, forward is the new way of the nose.
- [ ] Forward and a little to the right at once: a curve to the right. Then to the left. So far
      this has only flown in the simulator, so start with little tilt and plenty of room. If it
      turns too much or the wrong way, set `LEAN_TURN = 0` in `drone/drone_config.py` and flash
      the drone again.
- [ ] Up and down buttons.

Too nervous? Raise `TILT_FULL_SCALE_DEG` to 45 or 60.

## 5. The battery

- [ ] Hover low until the glove warns, and then until the drone lands by itself. Watch the clock.
- [ ] The report shows how far the voltage falls. In `drone/drone_config.py`, `BATTERY_LAND_V`
      is the level 01Studio's manual calls low, and `BATTERY_WARN_V` is a guess a little above
      it. If it lands with plenty left, lower them by 0.05 V at a time, never under 3.0 V.

## 6. The obstacle brake, if it has one

- [ ] In the hand, with `drone_monitor.py`: bring a wall closer. The distance follows and the
      forward stick falls to 0% at about 80 cm. Point it at the floor from flying height: it
      should not take the floor for an obstacle.
- [ ] In the air, slowly, against something soft such as a hanging sheet. Then a little faster.
- [ ] If it stops late, raise `BRAKE_STOP_CM`. If it rocks back and forth, lower
      `BRAKE_LEAN_BACK`. If it is too slow in open space, lower `BRAKE_COAST_S` a little.

It does not see to the sides, behind, or glass. It helps an attentive pilot and replaces none.
