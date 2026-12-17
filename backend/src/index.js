import 'dotenv/config'
import mongoose from 'mongoose'
import app from './app.js'

const port = Number(process.env.PORT || 3000)

if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.')
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.')

await mongoose.connect(process.env.MONGODB_URI)
await mongoose.connection.db.admin().command({ ping: 1 })
const server = app.listen(port, () => console.log(`Festival application listening on port ${port}`))

async function shutdown(signal) {
  console.log(`${signal} received; closing server.`)
  server.close(async () => {
    await mongoose.disconnect()
    process.exit(0)
  })
}
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
