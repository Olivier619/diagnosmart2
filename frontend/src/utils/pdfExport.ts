import type { DossierStateSnapshot } from './dossierStorage';

const PAGE_MARGIN = 14;
const LINE_HEIGHT = 5.2;

function sanitizePdfText(input: string): string {
  const normalized = (input || '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/€/g, 'EUR')
    .replace(/[•▪◦]/g, '-')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/→/g, '->')
    .replace(/\u00a0/g, ' ');

  let out = '';
  for (const ch of normalized) {
    const cp = ch.codePointAt(0) ?? 0;
    const isWhitespace = cp === 0x09 || cp === 0x0a || cp === 0x0d;
    const isAsciiPrintable = cp >= 0x20 && cp <= 0x7e;
    const isLatin1Printable = cp >= 0xa0 && cp <= 0xff;
    if (isWhitespace || isAsciiPrintable || isLatin1Printable) {
      out += ch;
    }
  }

  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

function formatGenderLabel(gender?: string): string {
  if (gender === 'male') return 'Homme';
  if (gender === 'female') return 'Femme';
  if (gender === 'other') return 'Autre';
  return 'Non précisé';
}

async function fileToJpegDataUrl(file: File): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  const isImage =
    mime.startsWith('image/') ||
    ['.png', '.jpg', '.jpeg', '.webp'].some(ext => name.endsWith(ext));
  if (!isImage) return null;

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Cannot load image for PDF'));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return null;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.85),
      width,
      height
    };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function exportDossierToPdf(
  snapshot: DossierStateSnapshot,
  dossierTitle?: string
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - PAGE_MARGIN * 2;
  let y = PAGE_MARGIN;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - PAGE_MARGIN - 8) {
      doc.addPage();
      y = PAGE_MARGIN;
    }
  };

  const writeWrapped = (
    rawText: string,
    options?: {
      fontSize?: number;
      bold?: boolean;
      color?: [number, number, number];
      indent?: number;
      lineGap?: number;
    }
  ) => {
    const text = sanitizePdfText(rawText);
    if (!text) return;

    const fontSize = options?.fontSize ?? 10;
    const bold = options?.bold ?? false;
    const color = options?.color ?? [31, 41, 55];
    const indent = options?.indent ?? 0;
    const lineGap = options?.lineGap ?? LINE_HEIGHT;

    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(color[0], color[1], color[2]);

    const lines = doc.splitTextToSize(text, contentWidth - indent) as string[];
    for (const line of lines) {
      ensureSpace(lineGap + 1);
      doc.text(line, PAGE_MARGIN + indent, y);
      y += lineGap;
    }
  };

  const writeSectionTitle = (title: string) => {
    ensureSpace(12);
    y += 3;
    doc.setFillColor(240, 253, 250);
    doc.setDrawColor(20, 184, 166);
    doc.roundedRect(PAGE_MARGIN, y - 4.5, contentWidth, 8, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(15, 118, 110);
    doc.text(sanitizePdfText(title), PAGE_MARGIN + 3, y + 1);
    y += 7.5;
  };

  // En-tête
  doc.setFillColor(13, 148, 136);
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(255, 255, 255);
  doc.text('DiagnoSmart - Dossier & Bilan Médical', PAGE_MARGIN, 11.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const dateStr = new Date().toLocaleString('fr-FR');
  const subtitleParts = [`Exporté le ${dateStr}`];
  if (dossierTitle?.trim()) {
    subtitleParts.unshift(sanitizePdfText(dossierTitle));
  }
  if (snapshot.usedModelInfo?.model) {
    subtitleParts.push(
      `IA : ${sanitizePdfText(snapshot.usedModelInfo.provider || '')} (${sanitizePdfText(snapshot.usedModelInfo.model)})`
    );
  }
  doc.text(subtitleParts.join('  |  '), PAGE_MARGIN, 19);

  y = 33;

  // Avertissement médical
  const disclaimerText =
    snapshot.disclaimer ||
    "AVIS IMPORTANT : Cet outil est uniquement informatif et ne remplace PAS un diagnostic médical professionnel. Consultez toujours un médecin. En cas d'urgence, appelez le 144 (Suisse), le 15 (SAMU) ou le 112.";
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const disclaimerLines = doc.splitTextToSize(sanitizePdfText(disclaimerText), contentWidth - 6) as string[];
  const disclaimerBoxHeight = disclaimerLines.length * 4.2 + 5;
  ensureSpace(disclaimerBoxHeight);
  doc.setFillColor(254, 252, 232);
  doc.setDrawColor(234, 179, 8);
  doc.roundedRect(PAGE_MARGIN, y - 3, contentWidth, disclaimerBoxHeight, 1.5, 1.5, 'FD');
  doc.setTextColor(133, 77, 14);
  for (let i = 0; i < disclaimerLines.length; i++) {
    doc.text(disclaimerLines[i], PAGE_MARGIN + 3, y + 1.5 + i * 4.2);
  }
  y += disclaimerBoxHeight + 2;

  // Alerte d'urgence éventuelle
  if (snapshot.isEmergency) {
    const urgText = `URGENCE DÉTECTÉE : ${snapshot.emergencyReason || 'Symptômes ou résultats critiques détectés. Appelez le 144 / 112.'}`;
    const urgLines = doc.splitTextToSize(sanitizePdfText(urgText), contentWidth - 6) as string[];
    const urgBoxHeight = urgLines.length * 4.6 + 6;
    ensureSpace(urgBoxHeight);
    doc.setFillColor(254, 226, 226);
    doc.setDrawColor(220, 38, 38);
    doc.roundedRect(PAGE_MARGIN, y - 3, contentWidth, urgBoxHeight, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(153, 27, 27);
    for (let i = 0; i < urgLines.length; i++) {
      doc.text(urgLines[i], PAGE_MARGIN + 3, y + 2 + i * 4.6);
    }
    y += urgBoxHeight + 3;
  }

  // 1. Profil Patient
  writeSectionTitle('1. Profil du patient');
  const p = snapshot.profile;
  const profileItems: string[] = [
    `Âge : ${p.age ? `${p.age} ans` : 'Non précisé'}`,
    `Sexe : ${formatGenderLabel(p.gender)}`,
    `Poids : ${p.weight ? `${p.weight} kg` : 'Non précisé'}`,
    `Taille : ${p.height ? `${p.height} cm` : 'Non précisée'}`,
    `IMC : ${p.bmi ? String(p.bmi) : 'Non calculé'}`
  ];
  writeWrapped(profileItems.join('   |   '), { fontSize: 9.5 });
  if (p.medicalHistory && p.medicalHistory.length > 0) {
    writeWrapped(`Antécédents médicaux : ${p.medicalHistory.join(', ')}`, { fontSize: 9.5 });
  }
  if (p.allergies && p.allergies.length > 0) {
    writeWrapped(`Allergies connues : ${p.allergies.join(', ')}`, { fontSize: 9.5 });
  }

  // 2. Symptômes déclarés
  writeSectionTitle('2. Symptômes déclarés');
  if (snapshot.symptoms.length === 0) {
    writeWrapped('Aucun symptôme saisi manuellement.', { fontSize: 9.5, color: [107, 114, 128] });
  } else {
    for (const s of snapshot.symptoms) {
      const details: string[] = [];
      if (s.duration) details.push(`depuis ${s.duration} jour(s)`);
      if (s.intensity) details.push(`intensité ${s.intensity}/10`);
      const suffix = details.length > 0 ? ` (${details.join(', ')})` : '';
      writeWrapped(`- ${s.name}${suffix}`, { fontSize: 9.5, indent: 2 });
    }
  }

  // 3. Rapports médicaux & notes
  writeSectionTitle('3. Rapports médicaux joints & notes');
  const fileNamesFromState = snapshot.files.map(
    f => `${f.name} (${(f.size / 1024).toFixed(0)} Ko)`
  );
  const fileNamesFromAnalysis = snapshot.reportAnalysis?.fileNames || [];
  if (fileNamesFromState.length > 0) {
    writeWrapped(`Fichiers joints : ${fileNamesFromState.join(', ')}`, { fontSize: 9.5 });
  } else if (fileNamesFromAnalysis.length > 0) {
    writeWrapped(`Fichiers analysés : ${fileNamesFromAnalysis.join(', ')}`, { fontSize: 9.5 });
  } else {
    writeWrapped('Aucun fichier joint.', { fontSize: 9.5, color: [107, 114, 128] });
  }

  if (snapshot.reportNotes.trim()) {
    y += 1;
    writeWrapped('Notes / texte du rapport :', { fontSize: 9.5, bold: true });
    writeWrapped(snapshot.reportNotes.trim(), { fontSize: 9.2, indent: 2 });
  }

  // 4. Analyse du rapport médical
  if (snapshot.reportAnalysis) {
    writeSectionTitle('4. Synthèse du rapport médical');
    if (snapshot.reportAnalysis.summary) {
      writeWrapped(snapshot.reportAnalysis.summary, { fontSize: 9.5 });
      y += 1.5;
    }
    if (snapshot.reportAnalysis.keyFindings.length > 0) {
      writeWrapped('Éléments clés / valeurs relevées :', { fontSize: 9.5, bold: true });
      for (const item of snapshot.reportAnalysis.keyFindings) {
        writeWrapped(`- ${item}`, { fontSize: 9.2, indent: 2 });
      }
      y += 1;
    }
    if (snapshot.reportAnalysis.extractedSymptoms.length > 0) {
      writeWrapped(
        `Signes cliniques identifiés : ${snapshot.reportAnalysis.extractedSymptoms.join(', ')}`,
        { fontSize: 9.5 }
      );
      y += 1;
    }
    if (snapshot.reportAnalysis.suggestedQuestions.length > 0) {
      writeWrapped('Questions utiles pour votre médecin :', { fontSize: 9.5, bold: true });
      for (const q of snapshot.reportAnalysis.suggestedQuestions) {
        writeWrapped(`- ${q}`, { fontSize: 9.2, indent: 2 });
      }
    }
  }

  // 5. Hypothèses diagnostiques
  if (snapshot.results && snapshot.results.length > 0) {
    writeSectionTitle('5. Hypothèses diagnostiques & recommandations');
    for (let idx = 0; idx < snapshot.results.length; idx++) {
      const disease = snapshot.results[idx];
      ensureSpace(16);
      writeWrapped(`${idx + 1}. ${disease.name}  (${disease.probability}%)`, {
        fontSize: 11,
        bold: true,
        color: [15, 118, 110]
      });
      if (disease.description) {
        writeWrapped(disease.description, { fontSize: 9.3, indent: 2 });
      }
      if (disease.treatments && disease.treatments.length > 0) {
        writeWrapped(`Traitements / prise en charge : ${disease.treatments.join(', ')}`, {
          fontSize: 9.2,
          indent: 2
        });
      }
      if (disease.relatedTests && disease.relatedTests.length > 0) {
        writeWrapped(`Examens complémentaires suggérés : ${disease.relatedTests.join(', ')}`, {
          fontSize: 9.2,
          indent: 2
        });
      }
      if (disease.whenToSeeDoctorUrgently && disease.whenToSeeDoctorUrgently.length > 0) {
        writeWrapped(
          `Signes d'alerte (consulter en urgence) : ${disease.whenToSeeDoctorUrgently.join(' ; ')}`,
          { fontSize: 9.2, indent: 2, color: [153, 27, 27] }
        );
      }
      y += 3;
    }
  }

  // Avertissements éventuels
  if (snapshot.analysisWarnings && snapshot.analysisWarnings.length > 0) {
    writeSectionTitle('Informations complémentaires');
    for (const w of snapshot.analysisWarnings) {
      writeWrapped(`- ${w}`, { fontSize: 9, color: [30, 64, 175] });
    }
  }

  // Annexes : images de rapports jointes
  const imageEmbeds: Array<{ name: string; dataUrl: string; width: number; height: number }> = [];
  for (const file of snapshot.files) {
    const img = await fileToJpegDataUrl(file);
    if (img) {
      imageEmbeds.push({ name: file.name, ...img });
    }
  }

  for (let i = 0; i < imageEmbeds.length; i++) {
    const img = imageEmbeds[i];
    doc.addPage();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 118, 110);
    doc.text(sanitizePdfText(`Annexe ${i + 1} - ${img.name}`), PAGE_MARGIN, PAGE_MARGIN + 4);

    const maxImgWidth = contentWidth;
    const maxImgHeight = pageHeight - PAGE_MARGIN * 2 - 14;
    const ratio = Math.min(maxImgWidth / img.width, maxImgHeight / img.height);
    const drawW = img.width * ratio;
    const drawH = img.height * ratio;
    doc.addImage(img.dataUrl, 'JPEG', PAGE_MARGIN, PAGE_MARGIN + 10, drawW, drawH);
  }

  // Pied de page avec pagination
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(107, 114, 128);
    doc.text(
      `DiagnoSmart - Document informatif (Page ${page}/${totalPages})`,
      pageWidth / 2,
      pageHeight - 6,
      { align: 'center' }
    );
  }

  const dateTag = new Date().toISOString().slice(0, 10);
  doc.save(`diagnosmart-bilan-${dateTag}.pdf`);
}
