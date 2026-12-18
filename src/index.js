import 'dotenv/config'
import app from '../backend/src/app.js'
import { connectToDatabase } from '../backend/src/database.js'

if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.')
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters.')

await connectToDatabase()

export default app
