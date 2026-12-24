# Lung Disease Detection System : PULMOAI

A full-stack web application that predicts lung diseases from chest X-ray images using a Machine Learning model, combined with a modern web interface for easy interaction.

---

## Tech Stack
**Frontend**
- HTML5, CSS3, JavaScript
- EJS (Embedded JavaScript templates)

**Backend**
- Node.js & Express.js
- MongoDB & Mongoose
- Multer (Multipart image upload handling)
- JSON Web Token (JWT) & Bcrypt (Authentication)

**Machine Learning**
- Python 3.10+
- TensorFlow / Keras (CNN model `lung_model.h5`)
- NumPy, Pillow, OpenCV

---

## Local Setup & Development

### 1. Install Node.js Dependencies
From the project root:
```bash
npm install
```

### 2. Configure Environment Variables
Create a `.env` file in the project root (see `.env.example`):
```env
PORT=3000
MONGO_URI=mongodb://127.0.0.1:27017/authtestapp
JWT_SECRET=replace_with_a_random_secret_of_at_least_32_characters
PYTHON_PATH=python
```

### 3. Start the Application
```bash
npm start
```
The app will be accessible at: `http://localhost:3000`

---

## Deployment to Vercel (vercel.app)

This repository is pre-configured for one-click deployment on [Vercel](https://vercel.com):

1. **Push to GitHub**:
   Ensure all changes are pushed to your `main` branch.

2. **Import into Vercel**:
   - Go to [vercel.com](https://vercel.com) and log in.
   - Click **Add New...** -> **Project**.
   - Select your repository: `Amit-kushwaha-002/Pulmo-AI-Early-Lung-Disease-Detection`.
   - Keep the root directory as `./` (default).
   - Framework preset: `Other`.

3. **Configure Environment Variables in Vercel**:
   Add the following in your Vercel Project Settings -> **Environment Variables**:
   - `MONGO_URI`: Your MongoDB Atlas connection string (e.g., `mongodb+srv://<user>:<password>@cluster0.mongodb.net/pulmoai?retryWrites=true&w=majority`)
   - `JWT_SECRET`: A secure random string for JWT token generation.
   - `AI_API_URL` (required for AI inference on Vercel): If hosting the Python TensorFlow model on a dedicated cloud service (like Render or Hugging Face Spaces), provide the prediction endpoint URL.

4. **Deploy**:
   - Click **Deploy**. Vercel will install dependencies and deploy the serverless Express application via `api/index.js` and `vercel.json`.

---

## Architecture

- **`api/index.js`**: Serverless function entrypoint for Vercel.
- **`vercel.json`**: Configures URL routing and includes view templates in serverless builds.
- **`backend/`**: Express application containing routes, models, views (EJS), and public assets.
- **`AI/model/`**: Trained deep learning model (`lung_model.h5`) and Python inference script (`predict.py`).

URL ;-   https://pulmo-ai-early-lung-disease-detection.vercel.app/

## Production readiness and troubleshooting

- Add `MONGO_URI` for the dedicated MongoDB Atlas database and a randomly generated `JWT_SECRET` (at least 32 characters) as sensitive **production** environment variables in Vercel. Redeploy after changes. Never commit these values.
- The Express server connects lazily to MongoDB and reuses the connection on subsequent requests. If the database is not configured or unreachable, database-dependent routes return 503 instead of silently using a local database in Vercel.
- GET `/health` (or `/api/health`) reports database connectivity and whether authentication and remote inference are configured, without disclosing secrets. A configured AI URL is not proof that the model is loaded; check the Python service's `/health` separately.
- Deploy the existing `AI/Dockerfile` on a persistent Python/container hosting service, with project root `AI/`. Verify `GET /health` returns `model_loaded: true`, configure the same random `AI_SERVICE_TOKEN` on the inference host and Vercel, then set `AI_API_URL` to the service's full HTTPS `/predict` endpoint on Vercel. The AI server uses bearer authentication; images are not served publicly. Node.js Vercel functions cannot execute the local TensorFlow application as configured. Uploaded images are temporary and are removed after processing; JPEG and PNG only, up to 4 MB. Sign-in is required for scans and patient records.
- Password reset is intentionally unavailable in production until a real email delivery service and persistent, rate-limited OTP storage are configured. For loopback development only, `DEV_LOG_OTP=true` enables the existing terminal-based test flow. Do not enable this on a shared server.
- This model is a research prototype, not a clinically validated diagnostic system; use only authorized de-identified test images. Do not use it for clinical decisions.

### Container inference deployment

Select a Docker web service with root directory `AI`, Dockerfile path `Dockerfile`, and health-check path `/health`. Provide `AI_SERVICE_TOKEN` as a secret (generate a random value, e.g. using `openssl rand -hex 32`). Use the same token on Vercel. The container honors the host's `PORT` environment variable and copies only the model instead of sample images. CPU TensorFlow still requires sufficient RAM; verify the host starts successfully before sending any images. Only use authorized de-identified test images for validation.
