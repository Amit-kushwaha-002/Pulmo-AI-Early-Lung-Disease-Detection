/* =========================
   IMAGE PREVIEW AFTER UPLOAD
========================= */

function previewScan(event) {

   let reader = new FileReader();

   reader.onload = function () {

      let preview = document.getElementById("scanPreview");

      preview.src = reader.result;
      preview.style.display = "block";

   }

   if (event.target.files[0]) reader.readAsDataURL(event.target.files[0]);

}


// Display only actual model responses, and never infer risk from error text.
function showScanResult(finding, probability, risk, diagnosis) {
  document.getElementById("finding").textContent = "Finding: " + finding;
  document.getElementById("probability").textContent = "Model output: " + probability;
  document.getElementById("risk").textContent = "Risk level: " + risk;
  document.getElementById("diagnosis").textContent = "Interpretation: " + diagnosis;
}

async function uploadScan() {
  const file = document.getElementById("scanFile").files[0];
  if (!file) return alert("Please select a scan image first!");
  if (file.size > 4 * 1024 * 1024) return alert("Please select an image under 4 MB.");

  const loader = document.getElementById("aiLoader");
  loader.style.display = "block";
  showScanResult("Analyzing...", "Pending", "Not assessed", "Waiting for model");
  const formData = new FormData();
  formData.append("file", file);

  try {
    const res = await fetch("/predict", { method: "POST", body: formData });
    const data = await res.json();
    if (!res.ok || !["Disease Detected", "Normal / Low Risk"].includes(data.status)) {
      showScanResult(data.message || "Prediction unavailable.", "Unavailable", "Not assessed", "No analysis performed");
      return;
    }
    const positive = data.status === "Disease Detected";
    const scores = positive ? data.predictions.join(" | ") : data.top_prediction;
    showScanResult(positive ? "Model flagged possible findings" : "No finding above model threshold",
      scores, "Not clinically assessed", "Research model output only. A qualified clinician must review the scan.");
  } catch {
    showScanResult("Prediction unavailable", "Unavailable", "Not assessed", "No analysis performed");
  } finally {
    loader.style.display = "none";
  }
}

function removeFile() {
  document.getElementById("scanFile").value = "";
  document.getElementById("scanPreview").style.display = "none";
  document.getElementById("uploadProgress").style.width = "0%";
  showScanResult("Waiting...", "Waiting...", "Not assessed", "Waiting for model");
}

/* =========================
   NOTIFICATION POPUP
========================= */

function showNotification(message) {

   let box = document.getElementById("notification");

   if (!box) return;

   box.innerText = message;

   box.style.display = "block";

   setTimeout(() => {

      box.style.display = "none";

   }, 3000);

}


/* =========================
   BUTTON CLICK ANIMATION
========================= */

let buttons = document.querySelectorAll("button");

buttons.forEach(btn => {

   btn.addEventListener("click", function () {

      btn.style.transform = "scale(0.95)";

      setTimeout(() => {
         btn.style.transform = "scale(1)";
      }, 200);

   });

});

