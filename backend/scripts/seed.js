import 'dotenv/config'
import bcrypt from 'bcrypt'
import mongoose from 'mongoose'
import { Event, Festival, User } from '../src/models.js'
import { parsePakistanDate, parsePakistanDateTime } from '../src/domain.js'

const required = [
  'MONGODB_URI', 'ADMIN_EMAIL', 'ADMIN_PASSWORD', 'ORGANIZER_ONE_EMAIL',
  'ORGANIZER_ONE_PASSWORD', 'ORGANIZER_TWO_EMAIL', 'ORGANIZER_TWO_PASSWORD',
]
for (const key of required) if (!process.env[key]) throw new Error(`${key} is required to seed the festival.`)

const firstDate = parsePakistanDate('2027-01-15')
const festivalClock = parsePakistanDateTime('2027-01-07T09:00', 'Festival clock')
const users = [
  { key:'admin', name:process.env.ADMIN_NAME || 'Festival Administrator', email:process.env.ADMIN_EMAIL, password:process.env.ADMIN_PASSWORD, role:'Admin' },
  { key:'organizer1', name:process.env.ORGANIZER_ONE_NAME || 'Dr. Ayesha Khan', email:process.env.ORGANIZER_ONE_EMAIL, password:process.env.ORGANIZER_ONE_PASSWORD, role:'Organizer' },
  { key:'organizer2', name:process.env.ORGANIZER_TWO_NAME || 'Prof. Bilal Hussain', email:process.env.ORGANIZER_TWO_EMAIL, password:process.env.ORGANIZER_TWO_PASSWORD, role:'Organizer' },
]
for (const user of users) if (user.password.length < 8) throw new Error(`${user.key} password must have at least 8 characters.`)

const eventSeeds = [
  { code:'DEVOPS1', title:'DevOps Relay', description:'A team relay covering source control, deployment pipelines and production monitoring.', format:'Competition', capacity:12, fee:2000, opening:'2027-01-06T09:00', closing:'2027-01-06T11:00', organizer:'organizer1' },
  { code:'WEBLAB1', title:'Modern Web Lab', description:'Build a responsive web experience with accessible design and modern browser tools.', format:'Workshop', capacity:20, fee:1800, opening:'2027-01-06T10:00', closing:'2027-01-06T12:00', organizer:'organizer2' },
  { code:'AIHACK1', title:'AI Product Hackathon', description:'Design and pitch an AI-powered campus solution in this fast-paced team challenge.', format:'Competition', capacity:22, fee:1500, opening:'2027-01-07T08:00', closing:'2027-01-07T11:00', organizer:'organizer1' },
  { code:'CYBER1', title:'Cybersecurity Bootcamp', description:'Practice secure coding, threat detection and digital forensics fundamentals.', format:'Workshop', capacity:22, fee:2200, opening:'2027-01-07T08:00', closing:'2027-01-07T12:00', organizer:'organizer1' },
  { code:'ROBO1', title:'Robo Sprint', description:'Build, test and race an autonomous mini robot on a timed obstacle course.', format:'Competition', capacity:18, fee:3000, opening:'2027-01-14T10:00', closing:'2027-01-14T12:00', organizer:'organizer1' },
  { code:'CLOUD1', title:'Cloud Architecture Lab', description:'Explore resilient cloud application architecture through a guided lab.', format:'Workshop', capacity:22, fee:2600, opening:'2027-01-14T13:00', closing:'2027-01-14T15:00', organizer:'organizer2' },
  { code:'DATA1', title:'Data Visualisation Sprint', description:'Turn a dataset into a concise, compelling visual story.', format:'Competition', capacity:16, fee:1200, opening:'2027-01-14T16:00', closing:'2027-01-14T18:00', organizer:'organizer2' },
]

await mongoose.connect(process.env.MONGODB_URI)
try {
  const savedUsers = {}
  for (const seed of users) {
    const email = seed.email.trim().toLowerCase()
    const passwordHash = await bcrypt.hash(seed.password, 12)
    const user = await User.findOneAndUpdate(
      { email },
      { $set: { name:seed.name, email, passwordHash, role:seed.role, university:'University Technology Festival' } },
      { new:true, upsert:true, runValidators:true, setDefaultsOnInsert:true },
    )
    savedUsers[seed.key] = user
  }
  await Festival.findByIdAndUpdate('festival', {
    $setOnInsert: { title:'University Technology Festival', firstDate, clock:festivalClock, datesLocked:true },
  }, { upsert:true, new:true, runValidators:true })

  for (const seed of eventSeeds) {
    const { organizer, opening, closing, ...event } = seed
    await Event.findOneAndUpdate(
      { code:event.code },
      { $setOnInsert: { ...event, organizer:savedUsers[organizer]._id, opening:parsePakistanDateTime(opening,'Opening'), closing:parsePakistanDateTime(closing,'Closing'), published:true } },
      { upsert:true, new:true, runValidators:true, setDefaultsOnInsert:true },
    )
  }
  console.log(`Seed complete: ${users.length} accounts and ${eventSeeds.length} published events.`)
} finally {
  await mongoose.disconnect()
}
