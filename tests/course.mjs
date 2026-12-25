import { Course, crossing, HOOPS, HOOP_RADIUS } from '../sim/course.js'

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
check(pass(0, 30) === 'best' && course.best === 20, 'the first lap is not the best one')
for (let i = 1; i < HOOPS.length; i++) pass(i, 30 + i)
check(pass(0, 55) === 'lap' && course.best === 20 && course.lastLap === 25, 'a slower lap replaced the best one')
console.log('course\n  ok')
