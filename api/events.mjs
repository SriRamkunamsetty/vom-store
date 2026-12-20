export default function handler(req,res) {
  // Local event streams are unavailable in the serverless preview.
  return res.status(204).end();
}
