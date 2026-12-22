// The Thai government fiscal year: 1 October to 30 September, named after the
// Buddhist-era year it ends in. October 2026 is already fiscal year 2570.
const yearOf = (year, month) => year + 543 + (month >= 10 ? 1 : 0);

// 'YYYY-MM-DD' → fiscal year number, or null.
export const fiscalYearOf = (dateStr) => {
  const m = /^(\d{4})-(\d{2})/.exec(String(dateStr || ''));
  return m ? yearOf(Number(m[1]), Number(m[2])) : null;
};

// As a string, the form the year picker and the statistics use.
export const currentFiscalYear = (now = new Date()) => String(yearOf(now.getFullYear(), now.getMonth() + 1));

// Every year the app has data for (it started in 2568) up to the current one.
export const fiscalYearOptions = (now = new Date()) => {
  const last = Number(currentFiscalYear(now));
  return Array.from({ length: Math.max(1, last - 2568 + 1) }, (_, i) => String(2568 + i));
};

export const fiscalYearStart = (fiscalYear) => `${Number(fiscalYear) - 544}-10-01`;

// 0 for October … 11 for September.
export const fiscalMonthIndex = (now = new Date()) => (now.getMonth() + 3) % 12;
