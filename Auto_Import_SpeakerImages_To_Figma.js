const PLUGIN_VERSION = "1.6.5";

function postUIMessage(message) {
  figma.ui.postMessage({ ...message, version: PLUGIN_VERSION });
}

figma.showUI(__html__, { width: 400, height: 450 });
postUIMessage({ type: "progress" });

function getNestedSections(node) {
  const sections = [];

  function visit(currentNode) {
    currentNode.children.forEach(child => {
      if (child.type === "SECTION") {
        sections.push(child);
        visit(child);
      }
    });
  }

  visit(node);
  return sections;
}

function getConferencePrefixFromPage() {
  const targetSection = figma.currentPage.children.find(child => child.type === "SECTION" && child.name === "Konferenzpräfix");
  if (!targetSection) return "";

  const textNode = targetSection.findOne(node => node.type === "TEXT");
  return textNode && textNode.characters ? textNode.characters.trim() : "";
}

setTimeout(() => {
  const allSections = getNestedSections(figma.currentPage);
  const conferencePrefix = getConferencePrefixFromPage();

  postUIMessage({
    type: "init",
    sections: allSections.map(s => ({ id: s.id, name: s.name })),
    conferencePrefix
  });
}, 500);

figma.ui.onmessage = async (msg) => {

  if (msg.type === "run-plugin") {

    const conferencePrefix = msg.conferencePrefix || "";

    // Fortschrittszustand direkt im vorhandenen UI anzeigen
    postUIMessage({ type: "progress" });

    // Figma soll den Fortschrittszustand erst rendern, bevor die schwere Arbeit startet
    await new Promise(resolve => setTimeout(resolve, 50));

    const selectedSectionIds = msg.selectedSectionIds;

    const selectedSections = selectedSectionIds
      .map(id => figma.getNodeById(id))
      .filter(n => n && n.type === "SECTION");

    const frames = Array.from(
      new Map(
        selectedSections
          .flatMap(section => [section, ...getNestedSections(section)])
          .flatMap(section =>
            section.children.filter(
              child =>
                child.type === "FRAME" &&
                child.children.some(c => c.name === "Speakerbild")
            )
          )
          .map(frame => [frame.id, frame])
      ).values()
    );

    const errors = [];
    await runPlugin(
      frames,
      errors,
      conferencePrefix,
      (current, total) => postUIMessage({ type: "progress-update", current, total }),
      msg.figmaOnly === true
    );

    // Ergebnisfenster im regulären Auswahl-Overlay anzeigen
    figma.showUI(__html__, { width: 800, height: 800 });
    postUIMessage({ type: "done", errors });
  }

  if (msg.type === "close-error-window") {
    figma.closePlugin("✅ Plugin fertig.");
  }
};

// ==========================
// HILFSFUNKTIONEN
// ==========================

const baseURL = "http://localhost:8888/bilder/";

function replaceUmlauts(str) {
  return str
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue")
    .replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue")
    .replace(/ß/g, "ss").replace(/æ/g, "ae").replace(/Æ/g, "Ae")
    .replace(/á|à|â|ã|å|ā/g, "a").replace(/Á|À|Â|Ã|Å|Ā/g, "A")
    .replace(/é|è|ê|ë|ē/g, "e").replace(/É|È|Ê|Ë|Ē/g, "E")
    .replace(/í|ì|î|ï|ī/g, "i").replace(/Í|Ì|Î|Ï|Ī/g, "I")
    .replace(/ó|ò|ô|õ|ø|ō/g, "o").replace(/Ó|Ò|Ô|Õ|Ø|Ō/g, "O")
    .replace(/ú|ù|û|ū|ů/g, "u").replace(/Ú|Ù|Û|Ū|Ů/g, "U")
    .replace(/ñ/g, "n").replace(/Ñ/g, "N")
    .replace(/ç/g, "c").replace(/Ç/g, "C")
    .replace(/ł/g, "l").replace(/Ł/g, "L")
    .replace(/đ/g, "d").replace(/Đ/g, "D")
    .replace(/š/g, "s").replace(/Š/g, "S")
    .replace(/ž/g, "z").replace(/Ž/g, "Z")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function removeTitles(name) {
  const titlePattern =
    /\b(dr|dr\.|dr\.-?ing\.?|dr-?ing|prof|prof\.|professor|pd|priv\.-?doz|privadoz|dipl\.-?ing|phd|mba|b\.?sc|m\.?sc|msc|mag)\.?/gi;

  return name
    .replace(titlePattern, "")
    .replace(/[.]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanLastName(lastName) {
  let val = replaceUmlauts(lastName.trim()).toLowerCase();
  val = val.replace(/['’`´\u0300-\u036F]/g, "_");
  val = val.replace(/\s+/g, "_");
  return val.replace(/_+/g, "_");
}

function cleanFirstName(firstName) {
  const cleaned = removeTitles(firstName);
  return replaceUmlauts(cleaned.trim())
    .replace(/-/g, "")
    .toLowerCase()
    .split(/\s+/)
    .join("_");
}
function getNameVariantsForFilePath(name, includeCompact = false) {
  const raw = (name || "").trim();
  if (!raw) return [];

  const normalized = replaceUmlauts(raw)
    .replace(/['’`´\u0300-\u036F]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/-+/g, "_")
    .replace(/_+/g, "_")
    .toLowerCase()
    .replace(/^_+|_+$/g, "");

  if (!normalized) return [];

  const parts = normalized.split("_").filter(Boolean);
  if (parts.length <= 1) {
    return [normalized];
  }

  const underscore = parts.join("_");
  const hyphen = parts.join("-");
  const variants = [underscore, hyphen];
  if (includeCompact) variants.push(parts.join(""));
  return [...new Set(variants)];
}
function matchesTextFieldName(node, fieldNames) {
  if (!node || node.type !== "TEXT") return false;

  const normalizedName = node.name.toLowerCase();
  return fieldNames.some(fieldName => {
    const normalizedFieldName = fieldName.toLowerCase();
    return (
      normalizedName === normalizedFieldName ||
      normalizedName === `item__${normalizedFieldName}` ||
      normalizedName === `speaker__${normalizedFieldName}`
    );
  }) && !!node.characters.trim();
}

function getUniqueIdText(frame) {
  const uniqueIdNode = frame.findOne(n => matchesTextFieldName(n, ["uniqueId", "item__uniqueId", "speaker__uniqueId"]));
  if (!uniqueIdNode || !uniqueIdNode.characters.trim()) return "";

  const uniqueId = uniqueIdNode.characters.trim();
  return `id${uniqueId.slice(uniqueId.lastIndexOf("_") + 1)}`;
}

function getItemTypeText(frame) {
  const itemTypeNames = ["type", "item__type", "Session", "Workshop", "Keynote", "Bootcamp"];
  const itemTypeNodeByName = frame.findOne(
    n => matchesTextFieldName(n, itemTypeNames)
  );
  if (itemTypeNodeByName) {
    const itemTypeText = itemTypeNodeByName.characters.trim();
    return itemTypeText.charAt(0).toUpperCase() + itemTypeText.slice(1).toLowerCase();
  }

  const speakerNameNode = frame.findOne(
    n => matchesTextFieldName(n, ["speaker__name", "item__name", "name"])
  );
  return speakerNameNode && speakerNameNode.characters.trim() ? "Speaker" : "";
}

function sanitizeFrameNameSegment(value) {
  if (!value) return "";

  return replaceUmlauts(value.trim())
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function buildFrameNamePrefix(namesCombined, conferencePrefix) {
  const cleanPrefix = sanitizeFrameNameSegment(conferencePrefix);
  return cleanPrefix ? `${namesCombined}_${cleanPrefix}` : namesCombined;
}

function appendFrameDimensionsToName(name, frame) {
  if (!frame || !frame.width || !frame.height) return name;

  const width = Math.round(frame.width);
  const height = Math.round(frame.height);
  const suffix = `${width}x${height}`;

  return name.endsWith(`_${suffix}`) ? name : `${name}_${suffix}`;
}

function getChannelSegment(frame) {
  if (!frame || !frame.width || !frame.height) return "";

  const width = Math.round(frame.width);
  const height = Math.round(frame.height);

  if (width === 1080 && height === 1080) return "SoMe_code";
  if (
    (width === 500 && height === 400) ||
    (width === 500 && height === 450)
  ) return "NL";
  return "";
}

function extractTicketNumberFromName(name) {
  if (!name) return "";

  const match = name.match(/\b(GT-\d{4,})\b/i);
  return match ? match[1] : "";
}

function getParentTicketNumber(frame) {
  const parent = frame.parent;
  if (!parent || !parent.name) return "";
  return extractTicketNumberFromName(parent.name);
}

function getSpeakerData(frame, errors) {
  const firstNameNode = frame.findOne(n =>
    matchesTextFieldName(n, ["firstName", "item__firstName", "speaker__firstName"])
  );

  const lastNameNode = frame.findOne(n =>
    matchesTextFieldName(n, ["lastName", "item__lastName", "speaker__lastName"])
  );

  if (!firstNameNode || !lastNameNode) {
    errors.push(
      `❌ "firstName/item__firstName/speaker__firstName" oder "lastName/item__lastName/speaker__lastName" fehlt im Frame "${frame.name}"`
    );
    return null;
  }

  const firstNames = firstNameNode.characters.split(",").map(s => s.trim()).filter(Boolean);
  const lastNames = lastNameNode.characters.split(",").map(s => s.trim()).filter(Boolean);

  if (firstNames.length !== lastNames.length) {
    errors.push(`⚠️ Anzahl Vor- und Nachnamen ungleich im Frame "${frame.name}"`);
  }

  return firstNames.map((fn, i) => ({
    firstName: removeTitles(fn),
    lastName: lastNames[i]
  }));
}


// ==========================
// HAUPTFUNKTION
// ==========================

async function runPlugin(frames, errors, conferencePrefix = "", onProgress = () => {}, figmaOnly = false) {
  for (let frameIndex = 0; frameIndex < frames.length; frameIndex++) {
    onProgress(frameIndex + 1, frames.length);
    await new Promise(resolve => setTimeout(resolve, 0));
    const frame = frames[frameIndex];

    const speakerbild = frame.children.find(c => c.name === "Speakerbild");
    if (!speakerbild) continue;

    const speakers = getSpeakerData(frame, errors);
    if (!speakers) continue;

    // Frame-Namen um Namen der Speaker erweitern
    const NamesCombined = speakers.map(s => `${cleanLastName(s.lastName)}_${cleanFirstName(s.firstName)}`).join("+");
    const speakerPrefix = NamesCombined;
    const frameNamePrefix = buildFrameNamePrefix(NamesCombined, conferencePrefix);
    const ticketNumber = getParentTicketNumber(frame);

    const itemTypeText = getItemTypeText(frame);
    const uniqueId = sanitizeFrameNameSegment(getUniqueIdText(frame));
    const channelSegment = getChannelSegment(frame);

    let frameNameBody = `${frameNamePrefix}`;
    if (channelSegment) {
      frameNameBody = `${frameNameBody}_${channelSegment}`;
    }
    if (itemTypeText) {
      frameNameBody = `${frameNameBody}_${sanitizeFrameNameSegment(itemTypeText)}`;
    }
    if (uniqueId) {
      frameNameBody = `${frameNameBody}_${uniqueId}`;
    }
    frameNameBody = appendFrameDimensionsToName(frameNameBody, frame);

    frame.name = ticketNumber
      ? `${speakerPrefix} / ${frameNameBody}_${ticketNumber}`
      : `${speakerPrefix} / ${frameNameBody}`;

    // Hilfstexte löschen (unterstütze item__*, speaker__* und ohne Präfix)
    frame
      .findAll(n => matchesTextFieldName(n, ["firstName", "item__firstName", "speaker__firstName"]))
      .forEach(n => n.remove());
    frame
      .findAll(n => matchesTextFieldName(n, ["lastName", "item__lastName", "speaker__lastName"]))
      .forEach(n => n.remove());
    frame
      .findAll(n => matchesTextFieldName(n, ["uniqueId", "item__uniqueId", "speaker__uniqueId"]))
      .forEach(n => n.remove());

    // Für mehrere Speaker klonen
    const nodes = [speakerbild];
    for (let i = 1; i < speakers.length; i++) {
      const clone = speakerbild.clone();
      clone.name = `Speakerbild_${i + 1}`;
      clone.x = speakerbild.x + i * 100;
      frame.appendChild(clone);
      nodes.push(clone);
    }

    // Bilder laden
    for (let i = 0; i < speakers.length; i++) {
      const { firstName, lastName } = speakers[i];
      const firstNameVariants = getNameVariantsForFilePath(firstName, true);
      const lastNameVariants = getNameVariantsForFilePath(lastName);

      const lookupName = (lastNameVariants[0] || cleanLastName(lastName));
      const firstLetter = (lookupName && lookupName.length > 0) ? lookupName[0] : "";
      const folder =
        ("abc".includes(firstLetter) && "abc/") ||
        ("def".includes(firstLetter) && "def/") ||
        ("ghi".includes(firstLetter) && "ghi/") ||
        ("jkl".includes(firstLetter) && "jkl/") ||
        ("mno".includes(firstLetter) && "mno/") ||
        ("pqr".includes(firstLetter) && "pqr/") ||
        ("st".includes(firstLetter) && "st/") ||
        ("uvw".includes(firstLetter) && "uvw/") ||
        ("xyz".includes(firstLetter) && "xyz/") ||
        "";

      const figmaFilenameCandidates = [];
      const filenameCandidates = [];
      for (const fn of firstNameVariants.length ? firstNameVariants : [cleanFirstName(firstName)]) {
        for (const ln of lastNameVariants.length ? lastNameVariants : [cleanLastName(lastName)]) {
          figmaFilenameCandidates.push(`${ln}_${fn}_frei_figma.png`);
          figmaFilenameCandidates.push(`${ln}_${fn}_dr_frei_figma.png`);
          filenameCandidates.push(
            `${ln}_${fn}_frei.png`,
            `${ln}-${fn}_frei.png`,
            `${ln}_${fn}_dr_frei.png`,
            `${ln}-${fn}_dr_frei.png`,
            `${ln}_${fn}_wp_1024x1024.jpg`,
            `${ln}-${fn}_wp_1024x1024.jpg`,
            `${ln}_${fn}_dr_wp_1024x1024.jpg`,
            `${ln}-${fn}_dr_wp_1024x1024.jpg`
          );
        }
      }

      const filenames = [...new Set(
        figmaOnly
          ? figmaFilenameCandidates
          : [...figmaFilenameCandidates, ...filenameCandidates]
      )];

      let success = false;
      const tried = [];
      const failureReasons = new Set();

      for (const f of filenames) {
        const url = baseURL + folder + f;
        const requestUrl = `${url}?_=${Date.now()}-${frameIndex}-${i}`;
        tried.push(requestUrl);

        try {
          const res = await fetch(requestUrl, { cache: "no-store" });
          if (!res.ok) {
            failureReasons.add(`HTTP ${res.status}`);
            continue;
          }

          const buffer = await res.arrayBuffer();
          const image = figma.createImage(new Uint8Array(buffer));
          nodes[i].fills = [{ type: "IMAGE", scaleMode: "FIT", imageHash: image.hash }];
          success = true;
          break;
        } catch (error) {
          failureReasons.add(error instanceof Error ? error.message : String(error));
        }
      }

      if (!success) {
        errors.push(
          `⚠️ ${figmaOnly ? "Kein Figma-optimiertes Bild" : "Kein Bild"} für "${firstName} ${lastName}" in Frame "${frame.name}"\n` +
          (failureReasons.size ? `Fehler: ${[...failureReasons].join(", ")}\n` : "") +
          tried.map(t => "  • " + t).join("\n")
        );
      }
    }
  }
}
