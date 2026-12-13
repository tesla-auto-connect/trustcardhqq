// 1. Paste your published Google Sheet CSV URL inside the quotes below when ready:
const GOOGLE_SHEET_CSV_URL = "https://docs.google.com/spreadsheets/d/16Po2WVTOxR8JWhx4vwjn7kLA2oBv8JXIYz1ivcCgIF4/export?format=csv";

// 2. Set your secret Owner Admin PIN (change "1234" to any PIN you want):
const ADMIN_PIN = "070627";

// 3. Starter directory database (automatically merges with your Google Sheet once connected):
let businesses = [
  {
    name: "SwiftFix Mobile & Screen Lab",
    category: "Phone & Laptop Repair",
    city: "Nnewi",
    address: "Opp. Nkwo Nnewi Main Market Gate, Nnewi",
    hours: "Mon - Sat: 8:00 AM - 6:30 PM",
    desc: "Express 45-minute iPhone & Samsung screen replacement, battery swaps, and motherboard repairs with warranty.",
    phone: "2348128745721",
    image: "",
    featured: true
  },
  {
    name: "PrimeGadgets UK-Used Hub",
    category: "Phones & Gadgets",
    city: "Onitsha",
    address: "Old Market Road Plaza, Suite 14, Onitsha",
    hours: "Mon - Sat: 8:30 AM - 6:00 PM",
    desc: "Factory-unlocked UK-used iPhones, Samsung flagships, and original GaN fast chargers with 7-day swap guarantee.",
    phone: "2348128745721",
    image: "",
    featured: true
  },
  {
    name: "VoltEdge Solar & Inverter Tech",
    category: "Solar & Electrical",
    city: "Awka",
    address: "Zik Avenue, Near Aroma Junction, Awka",
    hours: "24/7 Emergency Support",
    desc: "24/7 urgent inverter troubleshooting, lithium battery installation, and commercial solar setups.",
    phone: "2348128745721",
    image: "",
    featured: false
  },
  {
    name: "RapidRoute Dispatch & Waybill",
    category: "Logistics & Dispatch",
    city: "Lagos",
    address: "Ikeja Computer Village Hub, Lagos",
    hours: "Mon - Sun: 7:00 AM - 9:00 PM",
    desc: "Same-day city dispatch and inter-state express parcel waybill delivery with live rider updates.",
    phone: "2348128745721",
    image: "",
    featured: false
  },
  {
    name: "AutoCare Emergency Mobile Mechanic",
    category: "Auto & Mechanics",
    city: "Enugu",
    address: "Ogui Road Service Bay, Enugu",
    hours: "24/7 Roadside Assistance",
    desc: "24/7 roadside diagnostics, jump-starts, brake repairs, and urgent vehicle servicing.",
    phone: "2348128745721",
    image: "",
    featured: false
  },
  {
    name: "GlobalTech Wholesale & Export",
    category: "Phones & Gadgets",
    city: "Worldwide",
    address: "International Air Freight Hub",
    hours: "24/7 Online Orders",
    desc: "Bulk and single-unit factory unlocked smartphones shipped worldwide via insured DHL Express.",
    phone: "2348128745721",
    image: "",
    featured: true
  }
];

let currentlyDisplayed = [...businesses];

function getCategoryLabel(category) {
  const icons = {
    "Phone & Laptop Repair": "Repair & Tech Lab",
    "Phones & Gadgets": "Verified Gadget Store",
    "Solar & Electrical": "Solar & Power Hub",
    "Auto & Mechanics": "24/7 Auto Service",
    "Logistics & Dispatch": "Express Logistics"
  };
  return icons[category] || "Verified Business";
}

function renderListings(list) {
  const grid = document.getElementById("directoryGrid");
  const count = document.getElementById("resultCount");

  const sorted = [...list].sort((a, b) => (b.featured === true) - (a.featured === true));
  currentlyDisplayed = sorted;

  count.textContent = `Showing ${sorted.length} verified provider${sorted.length === 1 ? "" : "s"}`;

  if (sorted.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:40px; background:#fff; border-radius:14px; border:1px solid #e2e8f0;">
      <h3>No matching providers found yet</h3>
      <p style="color:#64748b; margin:8px 0 18px;">Know a trusted business in this category? Add them free so others can find them.</p>
      <a href="#for-business" class="btn-nav">+ Add Business Free</a>
    </div>`;
    return;
  }

  grid.innerHTML = sorted.map((item, idx) => {
    const hasImg = item.image && item.image.startsWith("http");
    const bannerContent = hasImg
      ? `<img src="${item.image}" alt="${item.name}" class="card-img" loading="lazy" />`
      : `<span>${getCategoryLabel(item.category)}</span>`;

    return `
      <div class="card ${item.featured ? "featured" : ""}">
        <div class="card-img-wrap">
          ${bannerContent}
          ${item.featured ? '<span class="badge-top">&#9733; Top Verified</span>' : ""}
        </div>
        <div class="card-body">
          <div>
            <span class="cat-tag">${item.category}</span>
            <h3>${item.name}</h3>
            <div class="meta"><span>City: ${item.city}</span><span>Fast Response</span></div>
            <p class="desc">${item.desc}</p>
          </div>
          <div class="actions">
            <a href="https://wa.me/${item.phone}?text=Hi%20${encodeURIComponent(item.name)},%20I%20found%20you%20on%20SwiftFind%20Directory%20and%20need%20urgent%20assistance." target="_blank" rel="noopener" class="btn btn-wa">WhatsApp</a>
            <a href="tel:+${item.phone}" class="btn btn-call">Call Now</a>
            <button onclick="openProfileModal(${idx})" class="btn btn-view">Details</button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

function filterListings() {
  const query = document.getElementById("searchInput").value.toLowerCase();
  const cat = document.getElementById("categoryFilter").value;
  const city = document.getElementById("cityFilter").value;

  const filtered = businesses.filter(b => {
    const matchesQuery =
      b.name.toLowerCase().includes(query) ||
      b.desc.toLowerCase().includes(query) ||
      b.category.toLowerCase().includes(query) ||
      b.city.toLowerCase().includes(query);
    const matchesCat = cat === "" || b.category === cat;
    const matchesCity = city === "" || b.city === city;
    return matchesQuery && matchesCat && matchesCity;
  });

  renderListings(filtered);
}

function quickFilter(category) {
  document.getElementById("categoryFilter").value = category;
  filterListings();
}

// Interactive Business Profile Modal
function openProfileModal(index) {
  const item = currentlyDisplayed[index];
  if (!item) return;

  document.getElementById("modalTitle").textContent = item.name;
  document.getElementById("modalContent").innerHTML = `
    <span class="cat-tag">${item.category}</span>
    ${item.featured ? '<span style="background:#f59e0b; color:#fff; font-size:0.72rem; font-weight:800; padding:3px 9px; border-radius:12px; margin-left:6px;">&#9733; Top Verified</span>' : ""}
    <p style="margin:12px 0 16px; color:#334155; font-size:0.95rem;">${item.desc}</p>
    <div class="modal-detail-row"><strong>Location:</strong><span>${item.city}</span></div>
    <div class="modal-detail-row"><strong>Address:</strong><span>${item.address || "Contact via WhatsApp for exact shop pin"}</span></div>
    <div class="modal-detail-row"><strong>Hours:</strong><span>${item.hours || "Mon - Sat: 8:00 AM - 6:00 PM"}</span></div>
    <div class="modal-detail-row"><strong>Direct Line:</strong><span>+${item.phone}</span></div>
    <div class="modal-actions">
      <a href="https://wa.me/${item.phone}?text=Hi%20${encodeURIComponent(item.name)},%20I%20found%20your%20profile%20on%20SwiftFind%20Directory." target="_blank" rel="noopener" class="btn btn-wa">Chat on WhatsApp</a>
      <a href="tel:+${item.phone}" class="btn btn-call">Call Directly</a>
    </div>
  `;
  document.getElementById("profileModal").style.display = "flex";
}

function closeProfileModal() {
  document.getElementById("profileModal").style.display = "none";
}

function closeModalOnBackdrop(event) {
  if (event.target.id === "profileModal") {
    closeProfileModal();
  }
}

// Secret Owner Admin Dashboard
function openAdminPrompt() {
  const entered = prompt("Enter Owner Admin PIN:");
  if (entered === ADMIN_PIN) {
    toggleAdmin(true);
  } else if (entered !== null) {
    alert("Incorrect PIN.");
  }
}

function toggleAdmin(show) {
  const panel = document.getElementById("adminPanel");
  panel.style.display = show ? "block" : "none";
  if (show) {
    updateAdminDashboard();
    panel.scrollIntoView({ behavior: "smooth" });
  }
}

function updateAdminDashboard() {
  const total = businesses.length;
  const featuredCount = businesses.filter(b => b.featured).length;
  const cities = new Set(businesses.map(b => b.city)).size;
  const categories = new Set(businesses.map(b => b.category)).size;

  document.getElementById("adminStatsGrid").innerHTML = `
    <div class="stat-box"><strong>${total}</strong><span>Total Businesses</span></div>
    <div class="stat-box"><strong>${featuredCount}</strong><span>&#9733; Top Verified</span></div>
    <div class="stat-box"><strong>${cities}</strong><span>Active Cities</span></div>
    <div class="stat-box"><strong>${categories}</strong><span>Categories</span></div>
  `;

  document.getElementById("adminTableBody").innerHTML = businesses.map(b => `
    <tr>
      <td>${b.name}</td>
      <td>${b.city}</td>
      <td>${b.category}</td>
      <td>${b.featured ? '<span style="color:#f59e0b; font-weight:700;">&#9733; Featured</span>' : "Free"}</td>
    </tr>
  `).join("");
}

// Google Sheet Auto-Sync
// Expected Columns: Timestamp | Name | Category | City | Desc | Phone | Address | Hours | ImageURL | Featured
async function loadFromGoogleSheet() {
  if (!GOOGLE_SHEET_CSV_URL) {
    renderListings(businesses);
    return;
  }
  try {
    const res = await fetch(GOOGLE_SHEET_CSV_URL);
    const csv = await res.text();
    const rows = csv.split("\n").slice(1);
    const sheetItems = rows.map(row => {
      const cols = row.split(",");
      if (cols.length < 6) return null;
      return {
        name: cols[1]?.trim() || "",
        category: cols[2]?.trim() || "General",
        city: cols[3]?.trim() || "Nigeria",
        desc: cols[4]?.trim() || "",
        phone: cols[5]?.trim().replace(/[^0-9]/g, "") || "",
        address: cols[6]?.trim() || "",
        hours: cols[7]?.trim() || "",
        image: cols[8]?.trim() || "",
        featured: (cols[9]?.trim().toLowerCase() === "yes")
      };
    }).filter(item => item && item.name);

    if (sheetItems.length > 0) {
      businesses = [...sheetItems, ...businesses];
    }
  } catch (e) {
    console.error("Sheet load error:", e);
  }
  renderListings(businesses);
}

loadFromGoogleSheet();
document.addEventListener("DOMContentLoaded", () => {
  // 1. Auto-fill Timestamp & Submit Form to SheetDB (Google Sheets)
  const swiftfindForm = document.getElementById("swiftfindForm");
  if (swiftfindForm) {
    swiftfindForm.addEventListener("submit", async (e) => {
      e.preventDefault();

      const timestampField = document.getElementById("formTimestamp");
      if (timestampField) {
        timestampField.value = new Date().toLocaleDateString("en-US");
      }

      const submitBtn = swiftfindForm.querySelector('button[type="submit"]');
      const originalText = submitBtn ? submitBtn.textContent : "Add Business Free →";
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Submitting...";
      }

      try {
        const response = await fetch("https://sheetdb.io/api/v1/rjxkmxuhhklva", {
          method: "POST",
          body: new FormData(swiftfindForm)
        });

        if (response.ok) {
          swiftfindForm.reset();
          const msg = document.createElement("p");
          msg.textContent = "✅ Business added! It is now saved in the directory.";
          msg.style.cssText = "color:#16a34a; font-weight:600; margin-top:10px; font-size:0.95rem;";
          swiftfindForm.appendChild(msg);
          setTimeout(() => msg.remove(), 6000);
        } else {
          alert("Submission failed. Please try again.");
        }
      } catch (err) {
        alert("Network error. Please check your connection.");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = originalText;
        }
      }
    });
  }

  // 2. Enforce 10-Message Limit & Trigger Upgrade Popup
  const MAX_FREE_MESSAGES = 10;
  const STORAGE_KEY = "swiftfind_msg_count";

  document.body.addEventListener("click", (e) => {
    const waLink = e.target.closest('a[href*="wa.me"]');
    if (!waLink) return;

    // Allow unlimited clicks to your own admin/support WhatsApp number
    if (waLink.href.includes("8128745721")) return;

    let count = parseInt(localStorage.getItem(STORAGE_KEY) || "0", 10);

    if (count >= MAX_FREE_MESSAGES) {
      e.preventDefault();
      const modal = document.getElementById("upgradeModal");
      if (modal) modal.style.display = "flex";
    } else {
      count += 1;
      localStorage.setItem(STORAGE_KEY, count.toString());
    }
  });
});
  // 2. Enforce 10-Message Limit & Trigger Upgrade Popup
  const MAX_FREE_MESSAGES = 10;
  const STORAGE_KEY = "swiftfind_msg_count";

  document.body.addEventListener("click", (e) => {
    // Detect either an <a href="...wa.me..."> link OR a <button> whose text is "WhatsApp"
    const waLink = e.target.closest('a[href*="wa.me"]');
    const clickedBtn = e.target.closest("button, a");
    const isBusinessWaBtn = clickedBtn && clickedBtn.textContent.trim().toLowerCase() === "whatsapp";

    if (!waLink && !isBusinessWaBtn) return;

    // Only exempt your "Book Setup →" support link, not business directory cards
    if (waLink && waLink.textContent.includes("Book Setup")) return;

    let count = parseInt(localStorage.getItem(STORAGE_KEY) || "0", 10);

    if (count >= MAX_FREE_MESSAGES) {
      e.preventDefault();
      e.stopImmediatePropagation(); // Stops onclick handlers on <button> elements too!
      const modal = document.getElementById("upgradeModal");
      if (modal) modal.style.display = "flex";
    } else {
      count += 1;
      localStorage.setItem(STORAGE_KEY, count.toString());
    }
  }, true); // "true" runs our check BEFORE any button's built-in onclick action!
document.getElementById('swiftfindForm').addEventListener('submit', function(e) {
  e.preventDefault();
  const form = this;
  const submitBtn = form.querySelector('button[type="submit"]');
  const originalText = submitBtn.innerText;

  // Show loading text while saving
  submitBtn.innerText = 'Creating...';
  submitBtn.disabled = true;

  fetch(form.action, {
    method: 'POST',
    body: new FormData(form)
  })
  .then(response => response.json())
  .then(data => {
    // Create a clean green success box right below the form
    const msg = document.createElement('div');
    msg.innerText = 'Successfully created! Going live...';
    msg.style.cssText = 'background:#dcfce7; color:#166534; padding:12px; border-radius:8px; margin-top:10px; text-align:center; font-weight:700;';
    form.appendChild(msg);

    form.reset();

    // Reload the page after 1.5 seconds so the new listing appears live
    setTimeout(() => {
      window.location.reload();
    }, 1500);
  })
  .catch(error => {
    submitBtn.innerText = originalText;
    submitBtn.disabled = false;
    alert('Something went wrong. Please try again.');
  });
});
