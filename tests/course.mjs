import { CITY_HOOPS, Course, crossing, HOOPS, HOOP_RADIUS } from '../sim/course.js'
import { Coach } from '../sim/coach.js'
import { readBest, writeBest } from '../sim/save.js'

function check(ok, what) {
  if (!ok) throw new Error(`course: ${what}`)
}

const around = ({ at, heading }, distance, up = 0) => {
  const h = heading * Math.PI / 180
  return [at[0] + distance * Math.cos(h), at[1] + distance * Math.sin(h), at[2] + up]
}

const hoop = HOOPS[1]
check(crossing(hoop, around(hoop, -0.1), around(hoop, 0.1)), 'straight through does not count')
check(!crossing(hoop, around(hoop, -0.3), around(hoop, -0.1)), 'counts before reaching the hoop')
const above = HOOP_RADIUS + 0.02
check(!crossing(hoop, around(hoop, -0.1, above), around(hoop, 0.1, above)), 'counts above the rim')

const course = new Course()
const pass = (i, t) => {
  course.update(around(HOOPS[i], -0.1), t)
  return course.update(around(HOOPS[i], 0.1), t)
}
check(pass(2, 1) === null, 'accepts a hoop out of order')
check(pass(0, 10) === 'hoop' && course.elapsed(12) === 2, 'the clock does not start at the first hoop')
for (let i = 1; i < HOOPS.length; i++) check(pass(i, 10 + i) === 'hoop', `hoop ${i} ignored`)
check(pass(0, 30) === 'best' && course.best.lap === 20 && course.gap === null, 'the first lap is not the best one')
check(course.best.splits.join() === '0,1,2,3,4,5', `splits ${course.best.splits}`)
for (let i = 1; i < HOOPS.length; i++) {
  pass(i, 30 + 1.5 * i)
  check(course.gap === 0.5 * i, `${course.gap} s behind at hoop ${i}`)
}
check(pass(0, 55) === 'lap' && course.best.lap === 20 && course.gap === 5 && course.lastLap === 25, 'a slower lap replaced the best one')
for (let i = 1; i < HOOPS.length; i++) pass(i, 55 + i)
check(pass(0, 74) === 'best' && course.gap === -1 && course.best.lap === 19, 'a faster lap is not the best one')

course.update(around(HOOPS[1], -0.1), 80)
course.jump()
check(course.update(around(HOOPS[1], 0.1), 80) === null && course.last === HOOPS[0], 'being carried through a hoop counts')

const kept = JSON.parse(JSON.stringify(writeBest(course.best, HOOPS)))
check(new Course(readBest(kept, HOOPS)).best.splits[5] === 5, 'the best lap is not read back')
check(readBest(kept, CITY_HOOPS) === null, 'a lap of another course counts')
check(readBest(20.5, HOOPS).lap === 20.5 && readBest(null, HOOPS) === null, 'the saves of version 1 are lost')
const old = new Course(readBest(20.5, HOOPS))
for (let i = 0; i < 2; i++) for (const p of [-0.1, 0.1]) old.update(around(HOOPS[i], p), i)
check(old.gap === null, 'a gap without splits to compare')

// A new pilot in the city: tilt, then climb to the second hoop, then turn to the third.
const coach = new Coach(CITY_HOOPS), says = (pos, heading, next, state = 'flying') => {
  coach.look({ pos, heading, state }, next, 'keys')
  return coach.lesson
}
check(says([0, 0, 0], 0, 0, 'idle') === null && says([0, 0, 0.8], 0, 0) === 'tilt', 'the first lesson is not to tilt')
check(coach.passed(0, 'keys').join() === 'keys.tilt', 'the first hoop teaches to tilt')
check(says([3, 0, 1.2], 0, 1) === 'climb' && coach.climb === 1, 'no word about the higher hoop')
check(says([4, 0, 1.8], 0, 1) === 'climb' && says([4, 0, 1.9], 0, 1) === null, 'it does not climb far enough')
check(says([4, 0, 2.7], 0, 1) === 'descend' && coach.climb === -1, 'no word about the lower hoop')
coach.passed(1, 'keys')
check(says([9.2, 0, 2], 0, 2) === 'turn' && says([9.2, 0, 2], -46, 2) === null, 'no word about the corner')
coach.passed(2, 'keys')
check(says([13.5, 5, 2.8], 90, 3) === null && coach.passed(3, 'keys') === null, 'it goes on after the last lesson')
coach.passed(0, 'pad'), coach.passed(1, 'pad')
coach.look({ pos: [9.2, 0, 2], heading: 0, state: 'flying' }, 2, 'pad')
check(coach.lesson === null, 'it asks for a turn where turning changes nothing')
coach.look({ pos: [3, 0, 1.2], heading: 0, state: 'flying' }, 1, 'phone')
check(coach.lesson === 'tilt', 'keys have taught the phone')
console.log('course\n  ok')
