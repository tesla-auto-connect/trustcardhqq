import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore, collection, doc, setDoc,updateDoc, getDoc, onSnapshot,query,limit } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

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

onSnapshot(query(collection(db, "businesses"), limit(100)), (snapshot) => {

  firebaseBusinesses = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
  window.renderLiveDirectory();
  if (window.renderAdminFollowUpPanel) window.renderAdminFollowUpPanel();
});

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  const nav = document.getElementById("nav-actions");
  if (!nav) return;
  if (user) {
    nav.innerHTML = '<button onclick="showView(\'dashboard\')" class="bg-emerald-700 text-white text-xs font-bold px-4 py-2 rounded-xl">My Dashboard</button>';
    if (!document.getElementById("view-auth").classList.contains("hidden")) window.showView("dashboard");
    if (window.renderAdminFollowUpPanel) window.renderAdminFollowUpPanel();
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
  window.showView("auth");
  const titleEl = document.getElementById("auth-title");
  const submitEl = document.getElementById("auth-submit-btn");
  const toggleTextEl = document.getElementById("auth-toggle-text");
  const toggleBtnEl = document.getElementById("auth-toggle-btn");
  if (titleEl) titleEl.textContent = signup ? "Create Account" : "Log In";
  if (submitEl) submitEl.textContent = signup ? "Sign Up" : "Log In";
  if (toggleTextEl) toggleTextEl.textContent = signup ? "Already have an account?" : "Don't have an account?";
  if (toggleBtnEl) toggleBtnEl.textContent = signup ? "Log In" : "Sign Up";
};


window.toggleAuthMode = () => window.openAuth(!isSignupMode);

window.handleEmailAuth = async (e) => {
  e.preventDefault();
    document.getElementById("login-error-msg")?.classList.add("hidden");
  const email = document.getElementById("auth-email").value.trim();
  const pass = document.getElementById("auth-password").value;
  try {
    if (isSignupMode) await createUserWithEmailAndPassword(auth, email, pass);
    else await signInWithEmailAndPassword(auth, email, pass);
    window.showView("dashboard");
    } catch (err) {
    const errorBox = document.getElementById("login-error-msg");
    let msg = "Something went wrong. Please check your details and try again.";

    if (err.code === "auth/invalid-credential" || err.code === "auth/wrong-password" || err.code === "auth/user-not-found") {
      msg = "Incorrect email or password. Please double-check and try again.";
    } else if (err.code === "auth/email-already-in-use") {
      msg = "An account with this email already exists. Please log in instead.";
    } else if (err.code === "auth/weak-password") {
      msg = "Password is too weak. Please use at least 6 characters.";
    } else if (err.code === "auth/invalid-email") {
      msg = "Please enter a valid email address.";
    } else if (err.code === "auth/too-many-requests") {
      msg = "Too many failed attempts. Please wait a few minutes and try again.";
    }

    if (errorBox) {
      errorBox.textContent = msg;
      errorBox.classList.remove("hidden");
    }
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
    document.getElementById("dashboard-user-email").textContent = currentUser.email;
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
              verified: false,
        ownerEmail: currentUser.email || "",
        createdAt: Date.now()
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
      <div class="px-4 pb-4 grid grid-cols-3 gap-2">
  <a href="https://wa.me/${b.whatsapp.replace(/^0/, '234').replace(/\D/g, '')}?text=${encodeURIComponent(`Hello ${b.name}, I found your business on SwiftFind Nigeria (swiftfindhq.com.ng) and would like to make an inquiry.`)}" target="_blank" class="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold py-2.5 rounded-xl text-center">WhatsApp</a>
  <a href="tel:${b.phone}" class="bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold py-2.5 rounded-xl text-center">Call Direct</a>
  <a href="mailto:victoraustin09967@gmail.com?subject=Support%20${encodeURIComponent(b.name)}" class="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold py-2.5 rounded-xl text-center">Gmail</a>
</div>


    </div>
  `).join("");
};

window.openVerifyModal = () => document.getElementById("verify-modal").classList.remove("hidden");
// ==========================================
// 3-DAY FOLLOW-UP & OPTIONAL HANDS-OFF BADGE
// ==========================================
window.getThreeDayPendingVendors = function () {
  const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
  const now = Date.now();

  return firebaseBusinesses.filter(b => {
    const joinedAt = b.createdAt ? Number(b.createdAt) : 0;
    const isThreeDaysOld = joinedAt > 0 && (now - joinedAt) >= THREE_DAYS_MS;
    return !b.verified && isThreeDaysOld && !b.followUpSent;
  });
};

window.sendThreeDayWhatsApp = async function (bizId, bizName, phone) {
  const cleanPhone = String(phone).replace(/^0/, "234").replace(/\D/g, "");
  const msg = encodeURIComponent(
    `Hello ${bizName}! Your business has been live on SwiftFind Nigeria (swiftfindhq.com.ng) for 3 days now and local buyers can find you for free.\n\n` +
    `Whenever you're ready to stand out at the top of search results with a Gold Verified Badge (₦5,000 one-time), you can activate it anytime on your profile at swiftfindhq.com.ng.\n\n` +
    `No pressure at all—wishing your business great sales!`
  );

  await updateDoc(doc(db, "businesses", bizId), { followUpSent: true });
  window.open(`https://wa.me/${cleanPhone}?text=${msg}`, "_blank");
};

window.sendThreeDayGmail = async function (bizId, bizName, ownerEmail) {
  const subject = encodeURIComponent(`Your ${bizName} listing on SwiftFind Nigeria`);
  const body = encodeURIComponent(
    `Hello ${bizName},\n\n` +
    `Your business has been live on SwiftFind Nigeria (swiftfindhq.com.ng) for 3 days now, and buyers can already reach you for free.\n\n` +
    `Whenever you'd like to rank at the top of search results with a Gold Verified Badge (₦5,000), you can activate it anytime on swiftfindhq.com.ng.\n\n` +
    `Best regards,\nSwiftFind Support`
  );

  await updateDoc(doc(db, "businesses", bizId), { followUpSent: true });
  window.location.href = `mailto:${ownerEmail}?subject=${subject}&body=${body}`;
};
// ==========================================
// PRIVATE ADMIN 3-DAY FOLLOW-UP PANEL
// ==========================================
window.renderAdminFollowUpPanel = function () {
  if (!currentUser || currentUser.email !== "victoraustin09967@gmail.com") return;

  let panel = document.getElementById("admin-followup-panel");
  if (!panel) {
    panel = document.createElement("div");
    panel.id = "admin-followup-panel";
    panel.className = "max-w-3xl mx-auto my-6 px-4";
    document.body.insertBefore(panel, document.querySelector("footer"));
  }

  const due = getThreeDayPendingVendors();
  if (due.length === 0) {
    panel.innerHTML = `<div class="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-900 font-semibold">Admin Queue: No 3-day follow-ups pending today.</div>`;
    return;
  }

  panel.innerHTML = `
    <div class="bg-amber-50 border border-amber-300 rounded-2xl p-5 shadow-sm">
      <h3 class="text-sm font-extrabold text-amber-950 mb-1">Admin 3-Day Upgrade Follow-Ups (${due.length})</h3>
      <p class="text-xs text-amber-800 mb-3">Send a friendly, zero-pressure Gold Badge invite to vendors live for 3+ days:</p>
      <div class="space-y-2">
        ${due.map(b => `
          <div class="bg-white p-3 rounded-xl border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div class="text-xs font-bold text-slate-900">${b.name}</div>
              <div class="text-[11px] text-slate-500">${b.hub} • ${b.category}</div>
            </div>
            <div class="flex gap-2">
              <button onclick="sendThreeDayWhatsApp('${b.id}', '${b.name.replace(/'/g, "")}', '${b.whatsapp}')" class="bg-emerald-600 text-white text-xs font-bold px-3 py-2 rounded-lg">WhatsApp</button>
              ${b.ownerEmail ? `<button onclick="sendThreeDayGmail('${b.id}', '${b.name.replace(/'/g, "")}', '${b.ownerEmail}')" class="bg-blue-600 text-white text-xs font-bold px-3 py-2 rounded-lg">Gmail</button>` : ""}
            </div>
          </div>
        `).join("")}
      </div>
    </div>
  `;
};
