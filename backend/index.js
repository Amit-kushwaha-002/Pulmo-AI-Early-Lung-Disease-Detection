const express = require('express');
const app = express();
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");
const methodOverride = require("method-override");
const cookieParser = require('cookie-parser');
const bcrypt = require('bcrypt'); 
const jwt = require('jsonwebtoken');

// Load .env if present (native Node.js v20.6+)
if (process.loadEnvFile) {
  try {
    process.loadEnvFile();
  } catch (e) {
    // .env is optional
  }
}

const ExpressError = require("./ExpressError");
const { User, Patient, Contact, connectDB, databaseConfigured } = require("./model/user");
const { randomInt } = require("node:crypto");

const port = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const authConfigured = () => Boolean(JWT_SECRET && JWT_SECRET.length >= 32);
const cookieOptions = { httpOnly: true, secure: Boolean(process.env.VERCEL || process.env.NODE_ENV === "production"), sameSite: "lax", path: "/", maxAge: 8 * 60 * 60 * 1000 };
const uploadDir = path.join(os.tmpdir(), "pulmo-ai-uploads");
fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({
  dest: uploadDir,
  limits: { fileSize: 4 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!["image/jpeg", "image/png"].includes(file.mimetype)) {
      return cb(new ExpressError(400, "Please upload a JPEG or PNG image."));
    }
    cb(null, true);
  }
});
const otpStore = new Map();
const localOTPEnabled = !process.env.VERCEL && process.env.NODE_ENV !== "production" && process.env.DEV_LOG_OTP === "true";

function signSession(res, user) {
  const token = jwt.sign({ sub: String(user._id) }, JWT_SECRET, { algorithm: "HS256", expiresIn: "8h" });
  res.cookie("token", token, cookieOptions);
}

async function requireDatabase(req, res, next) {
  try {
    await connectDB();
    next();
  } catch (err) {
    console.warn("Database unavailable:", err.name);
    if (req.is("application/json")) {
      return res.status(503).json({ success: false, error: "Database unavailable", message: "Database unavailable. Please try again later." });
    }
    return res.status(503).send("Database unavailable. Please try again later.");
  }
}

function requireAuthConfig(req, res, next) {
  if (!authConfigured()) return res.status(503).send("Authentication is not configured.");
  next();
}

async function requireDoctor(req, res, next) {
  if (!authConfigured()) return res.status(503).send("Authentication is not configured.");
  let decoded;
  try {
    decoded = jwt.verify(req.cookies.token || "", JWT_SECRET, { algorithms: ["HS256"] });
    if (!decoded.sub) throw new Error("Missing session subject");
  } catch {
    if (req.path === "/predict") return res.status(401).json({ status: "Authentication Required", message: "Please sign in before uploading an image." });
    return res.redirect("/login");
  }
  try {
    await connectDB();
    const doctor = await User.findById(decoded.sub).select("-password");
    if (!doctor) return res.redirect("/login");
    req.doctor = doctor;
    next();
  } catch (err) {
    console.warn("Doctor session lookup failed:", err.name);
    if (req.path === "/predict") return res.status(503).json({ status: "Service Unavailable", message: "Database unavailable." });
    return res.status(503).send("Database unavailable.");
  }
}

// View engine & static setup
app.set("views", path.join(__dirname, "views"));
app.set("view engine", "ejs");
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));
app.use(express.json());
// Same-origin application; do not enable cross-origin credential access.
app.use(cookieParser());
app.use(methodOverride("_method"));

// Verify the actual configured model service, not just the existence of a URL.
let aiHealth = { state: "unavailable", expires: 0 };
async function checkAI() {
  if (!process.env.AI_API_URL) return process.env.VERCEL ? "not_configured" : "local_unverified";
  if (!process.env.AI_SERVICE_TOKEN) return "token_not_configured";
  if (Date.now() < aiHealth.expires) return aiHealth.state;
  let state = "unavailable";
  try {
    const endpoint = new URL(process.env.AI_API_URL);
    if (process.env.VERCEL && endpoint.protocol !== "https:") throw new Error("HTTPS required");
    if (endpoint.pathname.endsWith("/predict")) endpoint.pathname = endpoint.pathname.replace(/\/predict$/, "/health");
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(8000), redirect: "error" });
    const result = await response.json();
    if (response.ok && result.model_loaded === true && result.authentication_configured === true) state = "connected";
  } catch {}
  aiHealth = { state, expires: Date.now() + 30000 };
  return state;
}

// Operational checks; do not disclose connection strings or secret values.
app.get(["/health", "/api/health"], async (req, res) => {
  let database = databaseConfigured() ? "unavailable" : "not_configured";
  if (databaseConfigured()) {
    try { await connectDB(); database = "connected"; } catch {}
  }
  const authentication = authConfigured() ? "configured" : "not_configured";
  const ai = await checkAI();
  const ready = database === "connected" && authentication === "configured";
  res.status(ready ? 200 : 503).json({ status: ready ? "ok" : "degraded", database, authentication, ai });
});

// Root & Home routes
app.get("/", (req, res) => {
  res.render("home.ejs");
});

app.get("/home", (req, res) => {
  res.render("home.ejs");
});

// Contact routes
app.get("/contact", (req, res) => {
  res.render("contact.ejs");
});

app.post('/contact', requireDatabase, async (req, res) => {
  try {
    const { name, email, message } = req.body;
    if (!name || !email || !message) {
      return res.status(400).json({ error: "All fields are required" });
    }
    const savedContact = await Contact.create({ name, email, message });
    res.json({ status: "success", id: savedContact._id });
  } catch (err) {
    console.error("Contact error:", err);
    res.status(500).json({ error: "Database insert failed" });
  }
});

// Authentication routes
app.get("/signup", (req, res) => {
  res.render("signup");
});

app.post("/signup", requireAuthConfig, requireDatabase, async (req, res) => {
  try {
    const { username, email, password, confirmPassword } = req.body || {};

    // Basic validation
    if (typeof username !== "string" || !username.trim() || typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
      return res.status(400).send("All fields are required");
    }

    if (confirmPassword && password !== confirmPassword) {
      return res.status(400).send("Passwords do not match");
    }

    // Check if user already exists
    const existingUser = await User.findOne({ email: email.trim().toLowerCase() });
    if (existingUser) {
      return res.status(400).send("Email already registered");
    }

    // Hash password
    const hash = await bcrypt.hash(password, 10);

    // Save new user
    const newUser = await User.create({
      username,
      email: email.trim().toLowerCase(),
      password: hash
    });
    signSession(res, newUser);

    // Redirect to profile
    res.redirect("/doctorprofile");
  } catch (err) {
    console.error("Signup error:", err);
    res.status(500).send("Error signing up");
  }
});

app.get("/login", (req, res) => {
  res.render("login");
});

app.post("/login", requireAuthConfig, requireDatabase, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== "string" || typeof password !== "string") return res.status(400).send("Email and password are required");
    const user = await User.findOne({ email: email.trim().toLowerCase() });
    if (!user || !await bcrypt.compare(password, user.password)) return res.status(401).send("Invalid email or password");
    signSession(res, user);
    res.redirect("/doctorprofile");
  } catch (err) {
    console.error("Login error:", err.name);
    res.status(500).send("Error logging in");
  }
});

app.get("/logout", (req, res) => {
  const { maxAge, ...clearOptions } = cookieOptions;
  res.clearCookie("token", clearOptions);
  res.redirect("/");
});

// Forgot Password & OTP Flow
app.get("/forgot-password", (req, res) => {
  res.render("forgot.ejs");
});

app.post("/send-otp", (req, res, next) => {
  if (!localOTPEnabled) return res.status(503).json({ success: false, message: "Password reset email service is not configured." });
  next();
}, requireDatabase, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: "Email is required" });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      return res.status(404).json({ success: false, message: "No registered account found with this email" });
    }

    // Generate a 6-digit OTP
    const otp = randomInt(100000, 1000000).toString();
    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes

    otpStore.set(normalizedEmail, { otp, expiresAt });
    console.log(`[AUTH] Password reset OTP for ${normalizedEmail}: ${otp}`);

    res.json({ success: true, message: "OTP sent successfully" });
  } catch (err) {
    console.error("Send OTP error:", err);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

app.post("/verify-otp", (req, res) => {
  if (!localOTPEnabled) return res.status(503).json({ success: false, message: "Password reset email service is not configured." });
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ success: false, message: "Email and OTP are required" });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const record = otpStore.get(normalizedEmail);
    if (!record) {
      return res.status(400).json({ success: false, message: "No OTP requested or session expired" });
    }

    if (Date.now() > record.expiresAt) {
      otpStore.delete(normalizedEmail);
      return res.status(400).json({ success: false, message: "OTP has expired" });
    }

    if (record.otp !== otp.trim()) {
      return res.status(400).json({ success: false, message: "Incorrect OTP code" });
    }

    res.json({ success: true, message: "OTP verified successfully" });
  } catch (err) {
    console.error("Verify OTP error:", err);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

app.post("/reset-password", (req, res, next) => {
  if (!localOTPEnabled) return res.status(503).json({ success: false, message: "Password reset email service is not configured." });
  next();
}, requireDatabase, async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;
    if (!email || !otp || !newPassword) {
      return res.status(400).json({ success: false, message: "All fields are required" });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: "Password must be at least 6 characters" });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const record = otpStore.get(normalizedEmail);
    if (!record || record.otp !== otp.trim() || Date.now() > record.expiresAt) {
      return res.status(400).json({ success: false, message: "Invalid or expired OTP session" });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await User.findOneAndUpdate({ email: normalizedEmail }, { password: hashedPassword });
    otpStore.delete(normalizedEmail);

    console.log(`[AUTH] Password successfully reset for ${normalizedEmail}`);
    res.json({ success: true, message: "Password reset successfully" });
  } catch (err) {
    console.error("Reset password error:", err);
    res.status(500).json({ success: false, message: "Failed to reset password" });
  }
});

// Edit profile (authenticated doctor can only access their own profile)
app.get("/doctorProfile/:id/edit", requireDoctor, (req, res) => {
  if (req.params.id !== String(req.doctor._id)) return res.status(403).send("Forbidden");
  res.render("edit.ejs", { user: req.doctor });
});

app.put("/doctorProfile/:id", requireDoctor, async (req, res) => {
  if (req.params.id !== String(req.doctor._id)) return res.status(403).send("Forbidden");
  try {
    const { email } = req.body || {};
    if (typeof email !== "string" || !email.trim()) return res.status(400).send("Email is required");
    await User.findByIdAndUpdate(req.doctor._id, { email: email.trim().toLowerCase() }, { runValidators: true });
    res.redirect("/doctorprofile");
  } catch (err) {
    res.status(err.code === 11000 ? 409 : 500).send("Error updating profile");
  }
});

app.get("/doctorprofile", requireDoctor, async (req, res) => {
  try {
    const doctor = req.doctor;
    const patients = await Patient.find({ doctor: doctor._id });
    res.render("userPage", { user: doctor, patients, totalPatients: patients.length });
  } catch (err) {
    console.error("Error loading doctor profile:", err.name);
    res.status(500).send("Error loading doctor profile");
  }
});

app.get("/addPatient", requireDoctor, (req, res) => res.render("add-patient.ejs"));

app.post("/addPatient", requireDoctor, async (req, res) => {
  try {
    const { name, dob: dateOfBirth, gender, diagnosis } = req.body || {};
    const dob = new Date(dateOfBirth);
    const today = new Date();
    if (!name || !gender || Number.isNaN(dob.getTime()) || dob > today) return res.status(400).send("Valid name, date of birth and gender are required");
    let age = today.getFullYear() - dob.getFullYear();
    const m = today.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--;

    await Patient.create({ name, dob, age, gender, diagnosis, doctor: req.doctor._id });
    res.redirect("/patientlist");
  } catch (err) {
    console.error("Error adding patient:", err.name);
    res.status(err.name === "ValidationError" ? 400 : 500).send("Error adding patient");
  }
});

app.get("/patientlist", requireDoctor, async (req, res) => {
  try {
    const patients = await Patient.find({ doctor: req.doctor._id });
    res.render("patientlist.ejs", { patients });
  } catch (err) {
    console.error("Error loading patient list:", err.name);
    res.status(500).send("Error loading patient list");
  }
});

app.delete("/patientlist/:id", requireDoctor, async (req, res) => {
  try {
    const patient = await Patient.findOneAndDelete({ _id: req.params.id, doctor: req.doctor._id });
    if (!patient) return res.status(404).send("Patient not found");
    res.redirect("/doctorprofile");
  } catch (err) {
    res.status(err.name === "CastError" ? 400 : 500).send("Error deleting patient");
  }
});

app.get("/about", (req, res) => {
  res.render("about.ejs");
});

app.get("/settings", requireDoctor, (req, res) => {
  res.render("settings.ejs");
});

app.get("/patient", requireDoctor, (req, res) => res.redirect("/patientlist"));
app.get("/patient/:id", requireDoctor, async (req, res) => {
  try {
    const patient = await Patient.findOne({ _id: req.params.id, doctor: req.doctor._id });
    if (!patient) return res.status(404).send("Patient not found");
    res.render("patient.ejs", { patient });
  } catch (err) {
    res.status(err.name === "CastError" ? 400 : 500).send("Error loading patient");
  }
});

app.get("/scan", (req, res) => {
  res.render("scan.ejs", { result: null });
});

// Prediction API: forward a temporary image to a configured inference service, or run the model locally.
function validPrediction(result) {
  return result && (
    (result.status === "Disease Detected" && Array.isArray(result.predictions) && result.predictions.every(x => typeof x === "string")) ||
    (result.status === "Normal / Low Risk" && typeof result.top_prediction === "string")
  );
}

function runLocalPrediction(filePath) {
  return new Promise((resolve, reject) => {
    const py = spawn(process.env.PYTHON_PATH || "python", [path.join(__dirname, "../AI/model/predict.py"), filePath]);
    let output = "";
    const timer = setTimeout(() => { py.kill(); reject(new Error("Inference timeout")); }, 45000);
    py.stdout.on("data", (chunk) => { output += chunk.toString(); });
    py.stderr.resume();
    py.on("error", (err) => { clearTimeout(timer); reject(err); });
    py.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error("Local model failed"));
      try {
        const first = output.indexOf("{"), last = output.lastIndexOf("}");
        if (first < 0 || last < first) throw new Error("Missing JSON output");
        resolve(JSON.parse(output.slice(first, last + 1)));
      } catch (err) { reject(err); }
    });
  });
}

app.post("/predict", requireDoctor, (req, res, next) => {
  if ((process.env.VERCEL && !process.env.AI_API_URL) || (process.env.AI_API_URL && !process.env.AI_SERVICE_TOKEN)) {
    return res.status(503).json({ status: "AI Service Not Configured", message: "The prediction service is not connected yet. No analysis was performed." });
  }
  next();
}, upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ status: "No File Uploaded", message: "Select a JPEG or PNG image." });
  try {
    const fileBuffer = await fs.promises.readFile(req.file.path);
    const jpeg = fileBuffer[0] === 0xff && fileBuffer[1] === 0xd8;
    const png = fileBuffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (!jpeg && !png) return res.status(400).json({ status: "Invalid Image", message: "Only JPEG and PNG images are supported." });
    let result;
    if (process.env.AI_API_URL) {
      const formData = new FormData();
      formData.append("file", new Blob([fileBuffer], { type: jpeg ? "image/jpeg" : "image/png" }), jpeg ? "scan.jpg" : "scan.png");
      const endpoint = new URL(process.env.AI_API_URL);
      if (process.env.VERCEL && endpoint.protocol !== "https:") throw new Error("Production inference requires HTTPS");
      const aiRes = await fetch(endpoint, {
        method: "POST", body: formData,
        headers: { Authorization: "Bearer " + process.env.AI_SERVICE_TOKEN },
        signal: AbortSignal.timeout(30000), redirect: "error"
      });
      if (!aiRes.ok) throw new Error("Inference service returned an error");
      result = await aiRes.json();
    } else {
      result = await runLocalPrediction(req.file.path);
    }
    if (!validPrediction(result)) throw new Error("Invalid inference response");
    await User.updateOne({ _id: req.doctor._id }, { $inc: { scanCount: 1 } }).catch(err => console.warn("Scan count update failed:", err.name));
    res.json(result);
  } catch (err) {
    console.error("Prediction request failed:", err.name);
    res.status(502).json({ status: "Prediction Failed", message: "No analysis was performed. Please try again when the AI service is available." });
  } finally {
    await fs.promises.unlink(req.file.path).catch(() => {});
  }
});

// Error handling middleware
app.use((err, req, res, next) => {
  const status = err instanceof multer.MulterError ? (err.code === "LIMIT_FILE_SIZE" ? 413 : 400) : err.status || 500;
  const message = status === 413 ? "Image exceeds the 4 MB upload limit." : status >= 500 ? "Something went wrong." : err.message;
  if (req.path === "/predict") return res.status(status).json({ status: "Upload Failed", message });
  res.status(status).send(message);
});

// Export for Vercel Serverless Function
module.exports = app;

// Listen when executed locally
if (require.main === module && !process.env.VERCEL) {
  app.listen(port, () => {
    console.log(`Pulmo AI server listening on port ${port}`);
  });
}
