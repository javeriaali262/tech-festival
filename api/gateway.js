import app from '../src/index.js'
import { routeVercelApiRequest } from '../backend/src/vercel.js'

export default function handler(req, res) {
  return routeVercelApiRequest(app, req, res)
}
