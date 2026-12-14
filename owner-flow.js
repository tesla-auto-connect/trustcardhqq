import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore, collection, doc, setDoc, getDoc, onSnapshot,query,limit } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCj7OPL2tq2gFR8jvgiaeagdMtWelkDErk",
  authDomain: "swiftfind-cacc3.firebaseapp.com",
  projectId: "swiftfind-cacc3",
  storageBucket: "swiftfind-cacc3.firebasestorage.app",
  messagingSenderId: "602060955597",
  appId: "1:602060955597:web:24067008ea00d7b78c6e84"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();

const CATEGORIES = [
  "Auto Spare Parts & Accessories", "Auto Mechanic & Rewire", "Electricals & Solar Installation",
  "Building Materials & Plumbing", "Phone & Laptop Repairs", "Fashion Designer & Tailor",
  "Hair Salon & Barbing", "Catering & Event Planning", "Welding & Metal Fabrication",
  "Carpentry & Furniture Making", "Aluminum & Glass Works", "POP & Interior Decoration",
  "Logistics, Dispatch & Haulage", "Generator Repair & Servicing", "AC & Refrigerator Technician",
  "Printing Press & Branding", "POS & Mobile Money Agent", "Pharmacy & Patent Medicine",
  "Supermarket & Provisions", "Agro-Allied & Poultry", "Real Estate & Property Agent",
  "Graphic Design & Web Development", "Photography & Videography", "Makeup Artist & Gele",
  "Shoe Making & Leather Works", "Laundry & Dry Cleaning", "Car Wash & Detailing",
  "Vulcanizer & Tire Alignment", "Solar & Inverter Sales", "Security & CCTV Installation",
  "Borehole Drilling & Water Treatment", "Tiles & Marble Installation"
];

let isSignupMode = true;
let currentUser = null;
let firebaseBusinesses = [];
let uploadedPhotoBase64 = "";

[document.getElementById("biz-category"), document.getElementById("filter-category")].forEach(sel => {
  if (!sel) return;
  CATEGORIES.forEach(cat => {
    const opt = document.createElement("option");
    opt.value = cat;
    opt.textContent = cat;
    sel.appendChild(opt);
  });
});

onSnapshot(query(collection(db, "businesses"), limit(20)), (snapshot) => {

  firebaseBusinesses = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
  window.renderLiveDirectory();
});

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  const nav = document.getElementById("nav-actions");
  if (!nav) return;
  if (user) {
    nav.innerHTML = '<button onclick="showView(\'dashboard\')" class="bg-emerald-700 text-white text-xs font-bold px-4 py-2 rounded-xl">My Dashboard</button>';
    if (!document.getElementById("view-auth").classList.contains("hidden")) window.showView("dashboard");
  } else {
    nav.innerHTML = '<button onclick="openAuth(false)" class="text-white text-sm font-bold px-3 py-2">Log In</button><button onclick="openAuth(true)" class="bg-emerald-700 text-white text-xs font-bold px-4 py-2 rounded-xl">+ Add Business Free</button>';
  }
});

window.showView = (v) => {
  ["home", "auth", "dashboard"].forEach(id => {
    const el = document.getElementById("view-" + id);
    if (el) el.classList.add("hidden");
  });
  const target = document.getElementById("view-" + v);
  if (target) target.classList.remove("hidden");
  if (v === "dashboard" && currentUser) loadUserDashboard();
};

window.startAddBusinessFlow = () => currentUser ? window.showView("dashboard") : window.openAuth(true);

window.openAuth = (signup = true) => {
  isSignupMode = signup;
  document.getElementById("auth-title").textContent = signup ? "Create Business Account" : "Welcome Back";
  document.getElementById("auth-submit-btn").textContent = signup ? "Create Free Account & Continue" : "Log In to Dashboard";
  document.getElementById("auth-toggle-text").textContent = signup ? "Already have an account?" : "New business owner?";
  document.getElementById("auth-toggle-btn").textContent = signup ? "Log In" : "Sign Up Free";
  window.showView("auth");
};

window.toggleAuthMode = () => window.openAuth(!isSignupMode);

window.handleEmailAuth = async (e) => {
  e.preventDefault();
  const email = document.getElementById("auth-email").value.trim();
  const pass = document.getElementById("auth-password").value;
  try {
    if (isSignupMode) await createUserWithEmailAndPassword(auth, email, pass);
    else await signInWithEmailAndPassword(auth, email, pass);
    window.showView("dashboard");
  } catch (err) { alert(err.message); }
};

window.handleGoogleAuth = async () => {
  try {
    await signInWithPopup(auth, googleProvider);
    window.showView("dashboard");
  } catch (err) { alert(err.message); }
};

window.logoutUser = async () => {
  await signOut(auth);
  window.showView("home");
};

async function loadUserDashboard() {
  document.getElementById("dashboard-user-email").textContent = "Logged in as: " + currentUser.email;
  const snap = await getDoc(doc(db, "businesses", currentUser.uid));
  if (snap.exists()) {
    const b = snap.data();
    document.getElementById("biz-name").value = b.name || "";
    document.getElementById("biz-category").value = b.category || "";
    document.getElementById("biz-hub").value = b.hub || "Nnewi";
    document.getElementById("biz-address").value = b.address || "";
    document.getElementById("biz-whatsapp").value = b.whatsapp || "";
    document.getElementById("biz-phone").value = b.phone || "";
    document.getElementById("biz-hours").value = b.hours || "";
    document.getElementById("biz-desc").value = b.description || "";
    document.getElementById("biz-cac").value = b.cac || "";
    if (b.photo) {
      uploadedPhotoBase64 = b.photo;
      const img = document.getElementById("photo-preview");
      img.src = b.photo;
      img.classList.remove("hidden");
    }
    if (b.verified) document.getElementById("verification-status-label").textContent = "Active ★ Top Verified";
  }
}

window.handlePhotoUpload = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      const maxWidth = 800;
      const scale = Math.min(1, maxWidth / image.width);
      canvas.width = image.width * scale;
      canvas.height = image.height * scale;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      uploadedPhotoBase64 = canvas.toDataURL("image/jpeg", 0.7);
      const img = document.getElementById("photo-preview");
      img.src = uploadedPhotoBase64;
      img.classList.remove("hidden");
    };
    image.src = evt.target.result;
  };
  reader.readAsDataURL(file);
};

window.showToast = (msg) => {
  const toast = document.createElement("div");
  toast.textContent = msg;
  toast.className = "fixed bottom-5 left-1/2 -translate-x-1/2 bg-slate-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-lg z-50";
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
};

window.saveAndPublishBusiness = async (e) => {
  e.preventDefault();
  if (!currentUser) return;
  const btn = document.getElementById("save-biz-btn");
  btn.disabled = true;
  btn.textContent = "Publishing...";
  try {
    await setDoc(doc(db, "businesses", currentUser.uid), {
      ownerUid: currentUser.uid,
      name: document.getElementById("biz-name").value.trim(),
      category: document.getElementById("biz-category").value,
      hub: document.getElementById("biz-hub").value,
      address: document.getElementById("biz-address").value.trim(),
      whatsapp: document.getElementById("biz-whatsapp").value.replace(/\D/g, ""),
      phone: document.getElementById("biz-phone").value.trim(),
      hours: document.getElementById("biz-hours").value.trim(),
      description: document.getElementById("biz-desc").value.trim(),
      cac: document.getElementById("biz-cac").value.trim(),
      photo: uploadedPhotoBase64,
      verified: false
    }, { merge: true });
    showToast("Published! Your business is now LIVE.");
  } catch (err) { alert(err.message); }
  btn.disabled = false;
  btn.textContent = "Save & Publish Business";
};

window.renderLiveDirectory = () => {
  const q = (document.getElementById("search-input")?.value || "").toLowerCase();
  const hub = document.getElementById("filter-hub")?.value || "";
  const cat = document.getElementById("filter-category")?.value || "";

  // Pull in your existing businesses and images from app.js + live Firebase businesses
  const legacyBusinesses = (typeof businesses !== "undefined" && Array.isArray(businesses))
    ? businesses.map(b => ({
        name: b.name || "",
        category: b.category || "",
        hub: b.city || b.hub || "",
        address: b.address || "",
        whatsapp: b.phone || b.whatsapp || "",
        phone: b.phone || "",
        hours: b.hours || "",
        description: b.desc || b.description || "",
        photo: b.image || b.photo || "",
        verified: b.featured || b.verified || false
      }))
    : [];

  const allBusinesses = [...firebaseBusinesses, ...legacyBusinesses];

  const filtered = allBusinesses
    .filter(b =>
      (!q || (b.name + b.category + b.description + b.address).toLowerCase().includes(q)) &&
      (!hub || b.hub === hub) &&
      (!cat || b.category === cat)
    )
    .sort((a, b) => (b.verified === true) - (a.verified === true));

  const countEl = document.getElementById("business-count");
  if (countEl) countEl.textContent = filtered.length;

  const grid = document.getElementById("directory-grid");
  if (!grid) return;

  if (!filtered.length) {
    grid.innerHTML = '<div class="col-span-full text-center py-12 text-slate-500 text-sm">No businesses match your filter.</div>';
    return;
  }

  grid.innerHTML = filtered.map(b => `
    <div class="bg-white rounded-2xl border ${b.verified ? 'border-amber-400 ring-1 ring-amber-200' : 'border-slate-200'} shadow-sm overflow-hidden flex flex-col justify-between">
      ${b.photo ? `<img src="${b.photo}" alt="${b.name}" class="w-full h-44 object-cover border-b border-slate-100" />` : ''}
      <div class="p-4">
        <div class="flex justify-between items-start gap-2 mb-2">
          <span class="text-[11px] font-semibold text-blue-800 bg-blue-50 px-2.5 py-0.5 rounded">${b.category}</span>
          ${b.verified ? '<span class="gold-badge text-[11px] font-extrabold px-2.5 py-0.5 rounded-full shrink-0">★ Top Verified</span>' : ''}
        </div>
        <h3 class="font-extrabold text-base text-slate-900">${b.name}</h3>
        <p class="text-xs text-slate-600 mt-1.5 line-clamp-2">${b.description}</p>
        <div class="mt-3 space-y-1 text-xs text-slate-500 border-t border-slate-100 pt-2.5">
          <div><strong>${b.hub}:</strong> ${b.address}</div>
          <div>${b.hours}</div>
        </div>
      </div>
      <div class="px-4 pb-4 grid grid-cols-2 gap-2">
        <a href="https://wa.me{b.whatsapp}" target="_blank" class="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold py-2.5 rounded-xl text-center">WhatsApp</a>
        <a href="tel:${b.phone}" class="bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold py-2.5 rounded-xl text-center">Call Direct</a>
      </div>
    </div>
  `).join("");
};

window.openVerifyModal = () => document.getElementById("verify-modal").classList.remove("hidden");
