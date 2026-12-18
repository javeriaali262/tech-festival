import mongoose from 'mongoose'

let connectionPromise

export async function connectToDatabase() {
  const uri = process.env.MONGODB_URI
  if (!uri) throw new Error('MONGODB_URI is required.')
  if (mongoose.connection.readyState === 1) return mongoose.connection

  if (mongoose.connection.readyState !== 2 || !connectionPromise) {
    connectionPromise = mongoose.connect(uri)
      .then(async () => {
        await mongoose.connection.db.admin().command({ ping: 1 })
        return mongoose.connection
      })
      .catch(error => {
        connectionPromise = null
        throw error
      })
  }

  return connectionPromise
}
