require("dotenv").config();

const express = require("express");
const Database = require("better-sqlite3");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;

if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 32) {
  console.error("Erreur : clé ADMIN_TOKEN absente ou invalide.");
  process.exit(1);
}

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));

app.use(express.json({ limit: "20kb" }));

const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, "orders.sqlite"));

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT UNIQUE NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  postal TEXT NOT NULL,
  city TEXT NOT NULL,
  total_cents INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  FOREIGN KEY(order_id) REFERENCES orders(id)
);
`);


const products = new Map();

db.exec(`
CREATE TABLE IF NOT EXISTS catalog_products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  emoji TEXT NOT NULL DEFAULT '🧩',
  image TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  performance TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
    CHECK(active IN (0,1))
);
`);

const catalogColumns = db.prepare("PRAGMA table_info(catalog_products)").all();
if (!catalogColumns.some(column => column.name === "affiliate_url")) {
  db.exec("ALTER TABLE catalog_products ADD COLUMN affiliate_url TEXT NOT NULL DEFAULT ''");
}

const initialProducts = [
  {id:1,name:"AMD Ryzen 7 7800X3D",category:"Processeur",price:39900,emoji:"🧠",image:"images/ryzen7800x3d.jpg",brand:"AMD",description:"Processeur haut de gamme destiné au gaming. Sa technologie 3D V-Cache augmente le cache disponible pour les jeux.",performance:"8 cœurs, 16 threads, boost jusqu'à 5 GHz et 96 Mo de cache L3. Socket AM5."},
  {id:2,name:"Intel Core i7 14700K",category:"Processeur",price:37900,emoji:"🧠",image:"images/intel14700k.jpg",brand:"Intel",description:"Processeur polyvalent pour les configurations gaming et les tâches exigeantes, avec une architecture hybride.",performance:"20 cœurs, dont 8 Performance et 12 Efficient, 28 threads et Turbo jusqu'à 5,6 GHz."},
  {id:3,name:"RTX 5070",category:"Carte graphique",price:64900,emoji:"🎮",image:"images/rtx5070.jpg",brand:"NVIDIA",description:"Carte graphique Blackwell conçue pour le gaming moderne, le ray tracing et les technologies d'intelligence artificielle.",performance:"12 Go GDDR7, 6 144 cœurs CUDA et compatibilité DLSS 4."},
  {id:4,name:"RX 9070 XT",category:"Carte graphique",price:69900,emoji:"🎮",image:"images/rx9070xt.jpg",brand:"AMD Radeon",description:"Carte graphique Radeon RX 9000 destinée aux joueurs recherchant de hautes performances graphiques.",performance:"Architecture RDNA 4, 16 Go GDDR6 et 4 096 processeurs de flux."},
  {id:5,name:"Corsair Vengeance 32GB DDR5",category:"RAM",price:11900,emoji:"💾",image:"images/corsair-ram.jpg",brand:"CORSAIR",description:"Mémoire Vengeance conçue pour les configurations gaming et les PC polyvalents.",performance:"32 Go DDR5. Fréquence et latence à confirmer selon la référence exacte du kit."},
  {id:6,name:"Kingston Fury 16GB DDR4",category:"RAM",price:5900,emoji:"💾",image:"images/kingston-ram.jpg",brand:"Kingston FURY",description:"Mémoire FURY Beast conçue pour les configurations gaming DDR4.",performance:"16 Go DDR4. Fréquence et profils XMP selon la référence du module."},
  {id:7,name:"Samsung 990 PRO 2TB",category:"Stockage",price:16900,emoji:"💿",image:"images/samsung-990pro.jpg",brand:"Samsung",description:"SSD NVMe haut de gamme pour les jeux, les logiciels et les transferts de fichiers volumineux.",performance:"2 To, PCIe 4.0 x4, jusqu'à 7 450 Mo/s en lecture et 6 900 Mo/s en écriture séquentielle."},
  {id:8,name:"WD Black SN770 1TB",category:"Stockage",price:8900,emoji:"💿",image:"images/wd-black-sn770.jpg",brand:"WD_BLACK",description:"SSD NVMe pensé pour améliorer la réactivité d'un PC gaming.",performance:"1 To, PCIe 4.0 x4, jusqu'à 5 150 Mo/s en lecture et 4 900 Mo/s en écriture."},
  {id:9,name:"NZXT H5 Flow",category:"Boîtier",price:10900,emoji:"🖥️",image:"images/nzxt-h5-flow.jpg",brand:"NZXT",description:"Boîtier moyen-tour orienté airflow, conçu pour favoriser la circulation de l'air.",performance:"Compatibilité avec plusieurs formats de cartes mères. Vérifier les dimensions des composants selon la version."},
  {id:10,name:"Corsair 4000D Airflow",category:"Boîtier",price:9900,emoji:"🖥️",image:"images/corsair-4000d.png",brand:"CORSAIR",description:"Boîtier moyen-tour conçu pour les configurations gaming avec une façade favorisant le flux d'air.",performance:"Format ATX, gestion des câbles RapidRoute et ventilateurs AirGuide sur la version standard."},
  {id:11,name:"MSI B650 Gaming Plus WiFi",category:"Carte mère",price:17900,emoji:"🧩",image:"images/msi-b650.jpg",brand:"MSI",description:"Carte mère gaming conçue pour les processeurs AMD Ryzen sur socket AM5.",performance:"Chipset B650, mémoire DDR5 et Wi-Fi intégré. Compatibilité processeur selon BIOS."},
  {id:12,name:"ASUS TUF Gaming B650-PLUS WiFi",category:"Carte mère",price:19900,emoji:"🧩",image:"images/asus-b650.png",brand:"ASUS TUF Gaming",description:"Carte mère destinée aux configurations AMD, avec une conception orientée gaming.",performance:"Socket AM5, chipset B650, DDR5 et Wi-Fi intégré."},
  {id:13,name:"Corsair RM850e 850W",category:"Alimentation",price:12900,emoji:"⚡",image:"images/corsair-rm850e.webp",brand:"CORSAIR",description:"Alimentation de la gamme RMe destinée aux configurations gaming puissantes.",performance:"850 W et câblage entièrement modulaire. Vérifier la révision pour les connecteurs exacts."},
  {id:14,name:"be quiet! Pure Power 12 M 750W",category:"Alimentation",price:11900,emoji:"⚡",image:"images/bequiet-750w.jpg",brand:"be quiet!",description:"Alimentation conçue pour les configurations modernes, avec une attention portée au silence.",performance:"750 W, certification 80 PLUS Gold et câblage modulaire."},
  {id:15,name:"Arctic Liquid Freezer III 360",category:"Refroidissement",price:11900,emoji:"❄️",image:"images/arctic-liquid-360.png",brand:"ARCTIC",description:"Refroidissement liquide tout-en-un destiné aux processeurs des configurations puissantes.",performance:"Radiateur de 360 mm, trois ventilateurs P12 PWM et ventilateur dédié au VRM."},
  {id:16,name:"DeepCool AK620",category:"Refroidissement",price:6900,emoji:"❄️",image:"images/deepcool-ak620.jpg",brand:"DeepCool",description:"Ventirad à double tour conçu pour les configurations exigeantes.",performance:"Six caloducs en cuivre et deux ventilateurs PWM de 120 mm."},
  {id:17,name:"Corsair iCUE AR120 RGB Triple Pack",category:"Ventilateur",price:3900,emoji:"🌀",image:"images/corsair-ar120.webp",brand:"CORSAIR",description:"Pack de trois ventilateurs avec éclairage RGB personnalisable.",performance:"Trois ventilateurs de 120 mm, PWM et éclairage RGB adressable."},
  {id:18,name:"be quiet! Light Wings 120mm PWM",category:"Ventilateur",price:2400,emoji:"🌀",image:"images/bequiet-lightwings.png",brand:"be quiet!",description:"Ventilateur combinant circulation d'air et éclairage ARGB.",performance:"120 mm, vitesse maximale annoncée de 1 700 tr/min et contrôle PWM."}
];

const insertInitialProduct = db.prepare(`
  INSERT OR IGNORE INTO catalog_products
  (id,name,category,price_cents,emoji,image,brand,description,performance,active)
  VALUES (@id,@name,@category,@price,@emoji,@image,@brand,@description,@performance,1)
`);

for (const product of initialProducts) {
  insertInitialProduct.run(product);
}

function refreshProducts() {
  products.clear();

  const rows = db.prepare(
    "SELECT * FROM catalog_products ORDER BY id"
  ).all();

  for (const p of rows) {
    products.set(p.id, [
      p.name, p.price_cents, p.category, p.emoji,
      p.image, p.brand, p.description, p.performance, p.active
    ]);
  }
}

refreshProducts();



db.exec(`
CREATE TABLE IF NOT EXISTS inventory (
  product_id INTEGER PRIMARY KEY,
  quantity INTEGER NOT NULL DEFAULT 0
    CHECK(quantity >= 0 AND quantity <= 10000)
);
`);

const seedStock = db.prepare(
  "INSERT OR IGNORE INTO inventory (product_id, quantity) VALUES (?, 0)"
);

for (const id of products.keys()) {
  seedStock.run(id);
}

const orderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: "Trop de tentatives. Réessaie dans 15 minutes." }
});


app.get("/api/stock", (req, res) => {
  res.set("Cache-Control", "no-store");

  const rows = db.prepare(
    "SELECT product_id, quantity FROM inventory"
  ).all();

  res.json({
    stock: Object.fromEntries(
      rows.map(row => [row.product_id, row.quantity])
    )
  });
});

app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "PC STORE" });
});

app.post("/api/orders", orderLimiter, (req, res) => {
  try {
    const body = req.body || {};
    const customer = body.customer || {};

    const clean = (value, max) =>
      typeof value === "string" ? value.trim().slice(0, max) : "";

    const name = clean(customer.name, 100);
    const email = clean(customer.email, 254).toLowerCase();
    const phone = clean(customer.phone, 25);
    const address = clean(customer.address, 200);
    const postal = clean(customer.postal, 12);
    const city = clean(customer.city, 100);

    if (name.length < 2 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !/^[+0-9().\s-]{6,25}$/.test(phone) ||
        address.length < 5 ||
        postal.length < 3 ||
        city.length < 2) {
      return res.status(400).json({
        error: "Vérifie les coordonnées du client."
      });
    }

    if (!Array.isArray(body.items) ||
        body.items.length < 1 ||
        body.items.length > 18) {
      return res.status(400).json({
        error: "Panier invalide."
      });
    }

    const quantities = new Map();

    for (const item of body.items) {
      const id = Number(item.id);
      const qty = Number(item.qty);

      if (!products.has(id) || !products.get(id)[8] ||
          !Number.isInteger(qty) ||
          qty < 1 || qty > 10) {
        return res.status(400).json({
          error: "Produit ou quantité invalide."
        });
      }

      const newQty = (quantities.get(id) || 0) + qty;

      if (newQty > 10) {
        return res.status(400).json({
          error: "Quantité maximale dépassée."
        });
      }

      quantities.set(id, newQty);
    }

    const items = [...quantities.entries()].map(([id, qty]) => {
      const [productName, price] = products.get(id);
      return {
        id,
        name: productName,
        qty,
        price,
        subtotal: price * qty
      };
    });

const readStock = db.prepare(
      "SELECT quantity FROM inventory WHERE product_id = ?"
    );

    for (const item of items) {
      const row = readStock.get(item.id);

      if (!row || item.qty > row.quantity) {
        return res.status(409).json({
          error: "Stock insuffisant pour : " + item.name
        });
      }
    }

    const total = items.reduce((sum, item) => sum + item.subtotal, 0);

    const reference =
      "PC-" + Date.now().toString(36).toUpperCase() +
      "-" + crypto.randomBytes(3).toString("hex").toUpperCase();

    const transaction = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO orders
        (reference, created_at, status, customer_name, email,
         phone, address, postal, city, total_cents)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        reference,
        new Date().toISOString(),
        "PENDING_PAYMENT",
        name, email, phone, address, postal, city, total
      );

      const insertItem = db.prepare(`
        INSERT INTO order_items
        (order_id, product_id, name, unit_price_cents, quantity)
        VALUES (?, ?, ?, ?, ?)
      `);

      for (const item of items) {
        insertItem.run(
          result.lastInsertRowid,
          item.id,
          item.name,
          item.price,
          item.qty
        );
      }
    });

    transaction();

    res.status(201).json({
      ok: true,
      reference,
      total: total / 100,
      status: "PENDING_PAYMENT"
    });

  } catch (error) {
    console.error("Erreur commande :", error.message);
    res.status(500).json({
      error: "Impossible d'enregistrer la commande."
    });
  }
});

function requireAdmin(req, res, next) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

  const expected = Buffer.from(ADMIN_TOKEN);
  const received = Buffer.from(token);

  if (received.length !== expected.length ||
      !crypto.timingSafeEqual(received, expected)) {
    return res.status(401).json({
      error: "Accès administrateur refusé."
    });
  }

  next();
}



function productData(row) {
  return {
    id: row.id,
    name: row.name,
    cat: row.category,
    price: row.price_cents / 100,
    emoji: row.emoji,
    image: row.image,
    brand: row.brand,
    description: row.description,
    performance: row.performance,
    affiliate_url: row.affiliate_url || "",
    active: Boolean(row.active)
  };
}

app.get("/api/products", (req, res) => {
  res.set("Cache-Control", "no-store");

  const rows = db.prepare(
    "SELECT * FROM catalog_products WHERE active = 1 ORDER BY id"
  ).all();

  res.json({ products: rows.map(productData) });
});

function normalizeProduct(body) {
  const clean = (value, max) =>
    typeof value === "string" ? value.trim().slice(0, max) : "";

  const name = clean(body.name, 120);
  const category = clean(body.category, 60);
  const price = Number(body.price);
  const emoji = clean(body.emoji, 12) || "🧩";
  const image = clean(body.image, 300);
  const brand = clean(body.brand, 80);
  const description = clean(body.description, 1500);
  const performance = clean(body.performance, 1500);
  const affiliate_url = clean(body.affiliate_url, 1000);

  if (affiliate_url) {
    try {
      const url = new URL(affiliate_url);
      if (url.protocol !== "https:" ||
          !["amazon.fr", "www.amazon.fr"].includes(url.hostname)) {
        return { error: "Le lien doit être une adresse HTTPS d'Amazon France." };
      }
    } catch {
      return { error: "Lien Amazon invalide." };
    }
  }

  if (name.length < 2 || category.length < 2) {
    return { error: "Le nom et la catégorie sont obligatoires." };
  }

  if (!Number.isFinite(price) || price < 0.01 || price > 100000) {
    return { error: "Prix invalide." };
  }

  if (image && (
    !/^images\/[A-Za-z0-9._/-]+$/.test(image) ||
    image.includes("..")
  )) {
    return { error: "La photo doit utiliser un chemin local du dossier images/." };
  }

  return {
    name,
    category,
    price_cents: Math.round(price * 100),
    emoji,
    image,
    brand,
    description,
    performance,
    affiliate_url,
    active: body.active === true ? 1 : 0
  };
}

app.get("/api/admin/products", adminLimiter, requireAdmin, (req, res) => {
  const rows = db.prepare(
    "SELECT * FROM catalog_products ORDER BY id"
  ).all();

  res.json({ products: rows.map(productData) });
});

app.post("/api/admin/products", adminLimiter, requireAdmin, (req, res) => {
  const product = normalizeProduct(req.body || {});

  if (product.error) {
    return res.status(400).json({ error: product.error });
  }

  try {
    const create = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO catalog_products
        (name,category,price_cents,emoji,image,brand,description,performance,active,affiliate_url)
        VALUES (@name,@category,@price_cents,@emoji,@image,@brand,@description,@performance,@active,@affiliate_url)
      `).run(product);

      db.prepare(
        "INSERT INTO inventory (product_id, quantity) VALUES (?, 0)"
      ).run(result.lastInsertRowid);

      return result.lastInsertRowid;
    });

    const id = create();
    refreshProducts();

    res.status(201).json({ ok: true, id });

  } catch (error) {
    console.error("Création produit :", error.message);
    res.status(500).json({ error: "Impossible de créer le produit." });
  }
});

app.patch("/api/admin/products/:id", adminLimiter, requireAdmin, (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: "Identifiant invalide." });
  }

  const product = normalizeProduct(req.body || {});

  if (product.error) {
    return res.status(400).json({ error: product.error });
  }

  const result = db.prepare(`
    UPDATE catalog_products SET
      name=@name,
      category=@category,
      price_cents=@price_cents,
      emoji=@emoji,
      image=@image,
      brand=@brand,
      description=@description,
      performance=@performance,
      affiliate_url=@affiliate_url,
      active=@active
    WHERE id=@id
  `).run({ ...product, id });

  if (!result.changes) {
    return res.status(404).json({ error: "Produit introuvable." });
  }

  refreshProducts();

  res.json({ ok: true, id });
});



app.get("/api/admin/stock", adminLimiter, requireAdmin, (req, res) => {
  const rows = db.prepare(
    "SELECT product_id, quantity FROM inventory ORDER BY product_id"
  ).all();

  res.json({
    stock: rows.map(row => ({
      id: row.product_id,
      name: products.get(row.product_id)[0],
      quantity: row.quantity
    }))
  });
});

app.patch("/api/admin/stock/:id", adminLimiter, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const quantity = req.body && req.body.quantity;

  if (!Number.isSafeInteger(id) || !products.has(id)) {
    return res.status(400).json({error: "Produit invalide."});
  }

  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 10000) {
    return res.status(400).json({error: "Quantité invalide."});
  }

  db.prepare(
    "UPDATE inventory SET quantity = ? WHERE product_id = ?"
  ).run(quantity, id);

  res.json({ok: true, id, quantity});
});

app.get("/api/admin/orders", adminLimiter, requireAdmin, (req, res) => {
  const orders = db.prepare(`
    SELECT * FROM orders ORDER BY id DESC LIMIT 100
  `).all();

  const getItems = db.prepare(`
    SELECT product_id, name, unit_price_cents, quantity
    FROM order_items WHERE order_id = ?
  `);

  res.json({
    orders: orders.map(order => ({
      ...order,
      items: getItems.all(order.id)
    }))
  });
});


app.patch("/api/admin/orders/:id/status", adminLimiter, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const status = req.body && req.body.status;

  const allowed = [
    "PENDING_PAYMENT",
    "PROCESSING",
    "SHIPPED",
    "COMPLETED",
    "CANCELLED"
  ];

  if (!Number.isSafeInteger(id) || id < 1 || !allowed.includes(status)) {
    return res.status(400).json({ error: "Commande ou statut invalide." });
  }

  const result = db.prepare(
    "UPDATE orders SET status = ? WHERE id = ?"
  ).run(status, id);

  if (!result.changes) {
    return res.status(404).json({ error: "Commande introuvable." });
  }

  res.json({ ok: true, status });
});

app.delete("/api/admin/orders/:id", adminLimiter, requireAdmin, (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: "Identifiant invalide." });
  }

  const order = db.prepare(
    "SELECT customer_name, email FROM orders WHERE id = ?"
  ).get(id);

  if (!order) {
    return res.status(404).json({ error: "Commande introuvable." });
  }

  // Suppression réservée à la commande fictive de test.
  if (order.customer_name !== "Client Test" ||
      order.email !== "test@example.com") {
    return res.status(403).json({
      error: "Seules les commandes de test peuvent être supprimées."
    });
  }

  const remove = db.transaction(() => {
    db.prepare("DELETE FROM order_items WHERE order_id = ?").run(id);
    db.prepare("DELETE FROM orders WHERE id = ?").run(id);
  });

  remove();

  res.json({ ok: true, message: "Commande de test supprimée." });
});

app.get("/admin", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.sendFile(path.join(__dirname, "admin.html"));
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.use("/images", express.static(path.join(__dirname, "images")));

app.use((req, res) => {
  res.status(404).json({ error: "Page introuvable." });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log("PC STORE serveur démarré !");
  console.log("Site : http://localhost:" + PORT);
  console.log("Base de données : data/orders.sqlite");
  console.log("API commandes : /api/orders");
});
