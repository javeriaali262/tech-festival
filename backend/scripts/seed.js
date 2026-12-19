import 'dotenv/config'
import bcrypt from 'bcrypt'
import mongoose from 'mongoose'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Event, Festival, User, Venue } from '../src/models.js'
import { parsePakistanDate, parsePakistanDateTime } from '../src/domain.js'

const required = [
  'MONGODB_URI', 'ADMIN_EMAIL', 'ADMIN_PASSWORD', 'ORGANIZER_ONE_EMAIL',
  'ORGANIZER_ONE_PASSWORD', 'ORGANIZER_TWO_EMAIL', 'ORGANIZER_TWO_PASSWORD',
  'PARTICIPANT_A_EMAIL', 'PARTICIPANT_A_PASSWORD',
  'PARTICIPANT_B_EMAIL', 'PARTICIPANT_B_PASSWORD',
  'PARTICIPANT_C_EMAIL', 'PARTICIPANT_C_PASSWORD',
]

const firstDate = parsePakistanDate('2027-01-15')
const festivalClock = parsePakistanDateTime('2027-01-07T09:00', 'Festival clock')

const eventSeeds = [
  { code:'DEVOPS1', title:'DevOps Relay', description:'A team relay covering source control, deployment pipelines and production monitoring.', format:'Competition', capacity:12, fee:2000, opening:'2027-01-06T09:00', closing:'2027-01-06T11:00', organizer:'organizer1' },
  { code:'WEBLAB1', title:'Modern Web Lab', description:'Build a responsive web experience with accessible design and modern browser tools.', format:'Workshop', capacity:20, fee:1800, opening:'2027-01-06T10:00', closing:'2027-01-06T12:00', organizer:'organizer2' },
  { code:'AIHACK1', title:'AI Product Hackathon', description:'Design and pitch an AI-powered campus solution in this fast-paced team challenge.', format:'Competition', capacity:22, fee:1500, opening:'2027-01-07T08:00', closing:'2027-01-07T11:00', organizer:'organizer1' },
  { code:'CYBER1', title:'Cybersecurity Bootcamp', description:'Practice secure coding, threat detection and digital forensics fundamentals.', format:'Workshop', capacity:22, fee:2200, opening:'2027-01-07T08:00', closing:'2027-01-07T12:00', organizer:'organizer1' },
  { code:'ROBO1', title:'Robo Sprint', description:'Build, test and race an autonomous mini robot on a timed obstacle course.', format:'Competition', capacity:18, fee:3000, opening:'2027-01-14T10:00', closing:'2027-01-14T12:00', organizer:'organizer1' },
  { code:'CLOUD1', title:'Cloud Architecture Lab', description:'Explore resilient cloud application architecture through a guided lab.', format:'Workshop', capacity:22, fee:2600, opening:'2027-01-14T13:00', closing:'2027-01-14T15:00', organizer:'organizer2' },
  { code:'DATA1', title:'Data Visualisation Sprint', description:'Turn a dataset into a concise, compelling visual story.', format:'Competition', capacity:16, fee:1200, opening:'2027-01-14T16:00', closing:'2027-01-14T18:00', organizer:'organizer2' },
]

export async function seed(env = process.env) {
  for (const key of required) if (!env[key]) throw new Error(`${key} is required to seed the festival.`)
  const users = [
    { key:'admin', name:env.ADMIN_NAME || 'Festival Administrator', email:env.ADMIN_EMAIL, password:env.ADMIN_PASSWORD, role:'Admin' },
    { key:'organizer1', name:env.ORGANIZER_ONE_NAME || 'Dr. Ayesha Khan', email:env.ORGANIZER_ONE_EMAIL, password:env.ORGANIZER_ONE_PASSWORD, role:'Organizer' },
    { key:'organizer2', name:env.ORGANIZER_TWO_NAME || 'Prof. Bilal Hussain', email:env.ORGANIZER_TWO_EMAIL, password:env.ORGANIZER_TWO_PASSWORD, role:'Organizer' },
    { key:'participantA', name:env.PARTICIPANT_A_NAME || 'Participant A (Test Login)', email:env.PARTICIPANT_A_EMAIL, password:env.PARTICIPANT_A_PASSWORD, role:'Participant', division:'A' },
    { key:'participantB', name:env.PARTICIPANT_B_NAME || 'Participant B', email:env.PARTICIPANT_B_EMAIL, password:env.PARTICIPANT_B_PASSWORD, role:'Participant', division:'B' },
    { key:'participantC', name:env.PARTICIPANT_C_NAME || 'Participant C', email:env.PARTICIPANT_C_EMAIL, password:env.PARTICIPANT_C_PASSWORD, role:'Participant', division:'C' },
  ]
  for (const user of users) {
    if (user.password.length < 8) throw new Error(`${user.key} password must have at least 8 characters.`)
  }
  const emails = users.map(user => user.email.trim().toLowerCase())
  if (new Set(emails).size !== emails.length) {
    throw new Error('Seed account email addresses must be unique.')
  }

  await mongoose.connect(env.MONGODB_URI)
  try {
    const savedUsers = {}
    for (const userSeed of users) {
      const email = userSeed.email.trim().toLowerCase()
      const passwordHash = await bcrypt.hash(userSeed.password, 12)
      const user = await User.findOneAndUpdate(
        { email },
        { $set: {
          name:userSeed.name,
          email,
          passwordHash,
          role:userSeed.role,
          division:userSeed.division,
          university:'University Technology Festival',
        } },
        { new:true, upsert:true, runValidators:true, setDefaultsOnInsert:true },
      )
      savedUsers[userSeed.key] = user
    }
    await Festival.findByIdAndUpdate('festival', {
      $setOnInsert: { title:'University Technology Festival', firstDate, clock:festivalClock, datesLocked:true },
    }, { upsert:true, new:true, runValidators:true })

    for (const seedEvent of eventSeeds) {
      const { organizer, opening, closing, ...event } = seedEvent
      await Event.findOneAndUpdate(
        { code:event.code },
        { $setOnInsert: { ...event, organizer:savedUsers[organizer]._id, opening:parsePakistanDateTime(opening,'Opening'), closing:parsePakistanDateTime(closing,'Closing'), published:true } },
        { upsert:true, new:true, runValidators:true, setDefaultsOnInsert:true },
      )
    }
    // Task 3: optional judges + venues (only when env values are supplied).
    const judgeSeeds = [1, 2, 3].map(n => ({
      name: env[`JUDGE_${n}_NAME`] || `Judge ${n}`,
      email: env[`JUDGE_${n}_EMAIL`], password: env[`JUDGE_${n}_PASSWORD`],
    })).filter(j => j.email && j.password)
    for (const judge of judgeSeeds) {
      if (judge.password.length < 8) throw new Error('Judge passwords must have at least 8 characters.')
      await User.findOneAndUpdate(
        { email: judge.email.trim().toLowerCase() },
        { $set: { name: judge.name, email: judge.email.trim().toLowerCase(),
          passwordHash: await bcrypt.hash(judge.password, 12), role: 'Judge',
          university: 'University Technology Festival' } },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
      )
    }
    const venueSeeds = [
      { code: 'HALLA', name: 'Main Hall A', seats: 150 },
      { code: 'HALLB', name: 'Main Hall B', seats: 130 },
      { code: 'LAB1', name: 'Computer Lab 1', seats: 30 },
    ]
    for (const venue of venueSeeds) {
      await Venue.findOneAndUpdate({ code: venue.code },
        { $setOnInsert: venue }, { upsert: true, new: true, runValidators: true })
    }
    console.log(`Seed complete: ${users.length} accounts, ${eventSeeds.length} published events, ${judgeSeeds.length} judges and ${venueSeeds.length} venues.`)
  } finally {
    await mongoose.disconnect()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await seed()
}
