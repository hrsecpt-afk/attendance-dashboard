// Official forms must come out identical on every device.
//
// They used to ask for "TH SarabunPSK", which only computers with that font
// installed have. Phones fell back to Google's Sarabun, whose letters are about
// 1.5 times as wide at the same point size: lines wrapped, labels overlapped and
// the form ran onto a second page, through the director's signature. The PDF is
// a picture taken on the device that makes it, so the damage was baked in.
import '../styles/formFont.css';
import html2pdf from 'html2pdf.js';

const FORM_FONT = 'Official Form Sarabun';
export const FORM_FONT_FAMILY = `"${FORM_FONT}", "TH SarabunPSK", "Sarabun", sans-serif`;

// Resolves once both weights are ready; throws if one cannot be loaded, since a
// form captured in another font is a broken form.
const loadFormFont = async () => {
  const faces = await Promise.all(
    ['400', '700'].map((weight) => document.fonts.load(`${weight} 20px "${FORM_FONT}"`, 'ใบลา'))
  );
  if (faces.some((loaded) => loaded.length === 0)) throw new Error('Form font could not be loaded');
};

// The html2pdf job for an A4 form element. Not async on purpose: the job is
// itself a promise, and an async function would await it away.
const formPdfJob = (element, filename) => {
  // Work on a copy without the id and classes that carry the small-screen
  // preview styles: page breaks are measured before the capture, in the
  // device's own viewport.
  const page = element.cloneNode(true);
  page.removeAttribute('id');
  page.className = '';
  page.querySelectorAll('.mobile-preview-attachment').forEach((el) => el.classList.remove('mobile-preview-attachment'));
  // A full 297mm rounds up to a pixel more than one page and added a blank one.
  page.style.minHeight = '296mm';

  return html2pdf()
    .set({
      margin: 0,
      filename,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true, letterRendering: true, backgroundColor: '#ffffff', windowWidth: 794 },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
    })
    .from(page);
};

export const saveFormPdf = async (element, filename) => {
  await loadFormFont();
  await formPdfJob(element, filename).save();
};

export const formPdfDataUri = async (element, filename) => {
  await loadFormFont();
  return formPdfJob(element, filename).outputPdf('datauristring');
};
