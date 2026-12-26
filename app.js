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

function isTopVerifiedActive(item, now = Date.now()) {
  if (item.isTopVerified !== true) return false;
  const expiry = item.verifiedUntil ?? item.verifiedExpiresAt ?? item.badgeExpiresAt;
  if (expiry == null) return false;
  const expiresAt = expiry && typeof expiry.toMillis === "function"
    ? expiry.toMillis()
    : expiry && typeof expiry.toDate === "function"
      ? expiry.toDate().getTime()
      : expiry instanceof Date
        ? expiry.getTime()
        : Number(expiry);
  return Number.isFinite(expiresAt) && expiresAt > now;
}

function isFeaturedListing(item) {
  return item.isTopVerified === true ? isTopVerifiedActive(item) : item.featured === true;
}

let topVerifiedExpiryTimer = null;

function scheduleTopVerifiedExpiryRefresh(items) {
  if (topVerifiedExpiryTimer) clearTimeout(topVerifiedExpiryTimer);
  const now = Date.now();
  const nextExpiry = items
    .filter(item => item.isTopVerified === true)
    .map(item => item.verifiedUntil ?? item.verifiedExpiresAt ?? item.badgeExpiresAt)
    .filter(expiry => expiry != null)
    .map(expiry => expiry && typeof expiry.toMillis === "function"
      ? expiry.toMillis()
      : expiry && typeof expiry.toDate === "function"
        ? expiry.toDate().getTime()
        : expiry instanceof Date
          ? expiry.getTime()
          : Number(expiry))
    .filter(expiry => Number.isFinite(expiry) && expiry > now)
    .sort((a, b) => a - b)[0];
  if (!nextExpiry) return;
  topVerifiedExpiryTimer = setTimeout(() => renderListings(currentlyDisplayed), Math.min(nextExpiry - now + 1, 2147483647));
}

function updateDirectorySeo(items) {
  const category = document.getElementById("categoryFilter")?.value || "";
  const city = document.getElementById("cityFilter")?.value || "";
  const title = category && city
    ? `Verified ${category} in ${city} | SwiftFind HQ`
    : city
      ? `Verified Businesses in ${city} | SwiftFind HQ`
      : category
        ? `Verified ${category} | SwiftFind HQ`
        : "Top Verified Businesses & Handwork Worldwide | SwiftFind HQ";
  const description = `Discover verified ${category ? category.toLowerCase() : "businesses and services"}${city ? ` in ${city}` : " worldwide"} on SwiftFind HQ. Compare local shops and contact businesses directly.`;
  document.title = title;
  const descriptionMeta = document.querySelector('meta[name="description"]');
  if (descriptionMeta) descriptionMeta.content = description;
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) canonical.href = `https://swiftfindhq.com.ng${window.location.pathname}`;
  const socialTitle = document.querySelector('meta[property="og:title"]');
  if (socialTitle) socialTitle.content = title;
  const socialDescription = document.querySelector('meta[property="og:description"]');
  if (socialDescription) socialDescription.content = description;
  const socialUrl = document.querySelector('meta[property="og:url"]');
  if (socialUrl) socialUrl.content = `https://swiftfindhq.com.ng${window.location.pathname}`;

  let structuredData = document.getElementById("directory-local-businesses");
  if (!structuredData) {
    structuredData = document.createElement("script");
    structuredData.id = "directory-local-businesses";
    structuredData.type = "application/ld+json";
    document.head.appendChild(structuredData);
  }
  structuredData.textContent = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": items.filter(item => item.name).map(item => {
      const url = item.id
        ? `https://swiftfindhq.com.ng/?biz=${encodeURIComponent(item.id)}`
        : "https://swiftfindhq.com.ng/";
      const schema = {
        "@type": "LocalBusiness",
        "@id": url,
        name: item.name,
        description: item.desc || "",
        url,
        telephone: item.phone ? `+${String(item.phone).replace(/\D/g, "")}` : undefined,
        image: /^https?:\/\//i.test(String(item.image || "")) ? item.image : undefined,
        address: {
          "@type": "PostalAddress",
          streetAddress: item.address || undefined,
          addressLocality: item.city || undefined,
          addressCountry: "NG"
        },
        openingHours: item.hours || undefined
      };
      if (Number(item.reviewCount) > 0) {
        schema.aggregateRating = {
          "@type": "AggregateRating",
          ratingValue: Number(item.ratingAverage),
          reviewCount: Number(item.reviewCount)
        };
      }
      return schema;
    })
  });
}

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

  const sorted = [...list].sort((a, b) =>
    Number(isTopVerifiedActive(b)) - Number(isTopVerifiedActive(a)) ||
    Number(isFeaturedListing(b)) - Number(isFeaturedListing(a))
  );
  currentlyDisplayed = sorted;
  scheduleTopVerifiedExpiryRefresh(sorted);
  updateDirectorySeo(sorted);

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
    const featured = isFeaturedListing(item);
    const hasImg = item.image && item.image.startsWith("http");
    const bannerContent = hasImg
      ? `<img src="${item.image}" alt="${item.name}" class="card-img" loading="lazy" />`
      : `<span>${getCategoryLabel(item.category)}</span>`;
    const reviewLink = `/review/${String(item.name || "business").toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;

    return `
      <div class="card ${featured ? "featured" : ""}">
        <div class="card-img-wrap">
          ${bannerContent}
          ${featured ? '<span class="badge-top">&#9733; Top Verified</span>' : ""}
        </div>
        <div class="card-body">
          <div>
            <span class="cat-tag">${item.category}</span>
            <h3>${item.name}</h3>
            <div class="meta"><span>City: ${item.city}</span><span>Fast Response</span></div>
            <div class="meta"><span>★ ${Number(item.ratingAverage || 0).toFixed(1)} (${Number(item.reviewCount || 0)} reviews)</span></div>
            <p class="desc">${item.desc}</p>
          </div>
          <div class="actions">
            <a href="https://wa.me/${item.phone}?text=Hi%20${encodeURIComponent(item.name)},%20I%20found%20you%20on%20SwiftFind%20Directory%20and%20need%20urgent%20assistance." target="_blank" rel="noopener" class="btn btn-wa">WhatsApp</a>
            <a href="tel:+${item.phone}" class="btn btn-call">Call Now</a>
            <button onclick="openProfileModal(${idx})" class="btn btn-view">Details</button>
          </div>
          <a href="${reviewLink}" class="mt-2 block text-center text-xs font-semibold text-blue-700">Read / write a review</a>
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
  const featured = isFeaturedListing(item);

  document.getElementById("modalTitle").textContent = item.name;
  document.getElementById("modalContent").innerHTML = `
    <span class="cat-tag">${item.category}</span>
    ${featured ? '<span style="background:#f59e0b; color:#fff; font-size:0.72rem; font-weight:800; padding:3px 9px; border-radius:12px; margin-left:6px;">&#9733; Top Verified</span>' : ""}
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
  const featuredCount = businesses.filter(isFeaturedListing).length;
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
      <td>${isFeaturedListing(b) ? '<span style="color:#f59e0b; font-weight:700;">&#9733; Featured</span>' : "Free"}</td>
    </tr>
  `).join("");
}

// Google Sheet Auto-Sync (Instant Load + Background Refresh)
const CACHE_KEY = "swiftfind_sheet_cache";
const starterBusinesses = [...businesses];

async function loadFromGoogleSheet() {
  // 1. Show cached listings (or starter businesses) immediately
  const cached = localStorage.getItem(CACHE_KEY);
  if (cached) {
    try {
      const parsedCache = JSON.parse(cached);
      if (parsedCache.length > 0) {
        businesses = [...parsedCache, ...starterBusinesses];
      }
    } catch (e) {}
  }
  renderListings(businesses);

  // 2. Fetch latest Google Sheet rows in the background
  if (!GOOGLE_SHEET_CSV_URL) return;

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
        featured: (cols[9]?.trim().toLowerCase() === "yes" || cols[9]?.trim().toLowerCase() === "true")
      };
    }).filter(item => item && item.name);

    if (sheetItems.length > 0) {
      localStorage.setItem(CACHE_KEY, JSON.stringify(sheetItems));
      businesses = [...sheetItems, ...starterBusinesses];
      renderListings(businesses);
    }
  } catch (e) {
    console.error("Sheet load error:", e);
  }
}

loadFromGoogleSheet();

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
});
// --- REFERRAL LINK TRACKING & GENERATOR ---
(function initReferralSystem() {
  const urlParams = new URLSearchParams(window.location.search);
  const refCode = urlParams.get("ref");

  // 1. Save referral code if visitor arrived via ?ref= link
  if (refCode && refCode.trim() !== "") {
    localStorage.setItem("swiftfind_referrer", refCode.trim());
  }
})();

function generateMyRefLink() {
  const input = document.getElementById("refNameInput");
  const outputBox = document.getElementById("refLinkResult");
  const linkInput = document.getElementById("generatedRefUrl");

  if (!input || !input.value.trim()) {
    alert("Please enter your name or phone number first.");
    return;
  }

  const cleanCode = input.value.trim().replace(/[^a-zA-Z0-9_-]/g, "");
  const fullLink = `${window.location.origin}/?ref=${encodeURIComponent(cleanCode)}`;

  linkInput.value = fullLink;
  outputBox.classList.remove("hidden");
}

function copyRefLink() {
  const linkInput = document.getElementById("generatedRefUrl");
  linkInput.select();
  navigator.clipboard.writeText(linkInput.value);
  alert("Referral link copied! Share it on WhatsApp.");
}
  
