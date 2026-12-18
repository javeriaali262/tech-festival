import mongoose from 'mongoose'
import { RegistrationSerialization } from './models.js'

const serializationId = 'registration'

async function ensureSerializationDocument() {
  try {
    await RegistrationSerialization.updateOne(
      { _id: serializationId },
      { $setOnInsert: { sequence: 0 } },
      { upsert: true, setDefaultsOnInsert: true },
    )
  } catch (error) {
    if (error?.code !== 11000) throw error
    const existing = await RegistrationSerialization.findById(serializationId)
    if (!existing) throw error
  }
}

export async function withRegistrationTransaction(action) {
  if (typeof action !== 'function') throw new TypeError('A registration transaction action is required.')
  await ensureSerializationDocument()

  const session = await mongoose.startSession()
  try {
    let result
    await session.withTransaction(async () => {
      const serialization = await RegistrationSerialization.findOneAndUpdate(
        { _id: serializationId },
        { $inc: { sequence: 1 } },
        { new: true, session },
      )
      if (!serialization) throw new Error('Registration serialization document is missing.')
      result = await action({ session, submitSeq: serialization.sequence })
    })
    return result
  } finally {
    await session.endSession()
  }
}
