const mongoose = require("mongoose");

const databaseConfigured = () => Boolean(process.env.MONGO_URI || process.env.MONGODB_URI || !process.env.VERCEL);
let pendingConnection;
async function connectDB() {
  if (mongoose.connection.readyState === 1) return mongoose;
  if (pendingConnection) return pendingConnection;
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI || (!process.env.VERCEL ? "mongodb://127.0.0.1:27017/authtestapp" : "");
  if (!uri) throw new Error("Database is not configured");
  pendingConnection = mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
    maxPoolSize: 5,
    bufferCommands: false
  }).then(() => mongoose).finally(() => { pendingConnection = undefined; });
  return pendingConnection;
}

// User schema
const userSchema = new mongoose.Schema({
  username: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  scanCount: { type: Number, default: 0, min: 0 }
});

const User = mongoose.models.User || mongoose.model("User", userSchema);

// Patient schema
const patientSchema = new mongoose.Schema({
  name: { type: String, required: true },
  dob: { type: Date, required: true },
  age: { type: Number },
  gender: { type: String, enum: ["Male", "Female", "Other"], required: true },
  diagnosis: { type: String },
  doctor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  createdAt: { type: Date, default: Date.now },
  scanImage: { type: String }
});

const Patient = mongoose.models.Patient || mongoose.model("Patient", patientSchema);

// Contact Inquiry schema
const contactSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true },
  message: { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
});

const Contact = mongoose.models.Contact || mongoose.model("Contact", contactSchema);

module.exports = { User, Patient, Contact, connectDB, databaseConfigured };
