// Liquid US large caps the system may trade (keeps spreads tight and news coverage good). ticker -> sector.
const RAW: Record<string, string[]> = {
  Technology: ["AAPL","MSFT","NVDA","AVGO","ORCL","CRM","ADBE","AMD","INTC","QCOM","CSCO","IBM","NOW","INTU","MU","AMAT","LRCX","KLAC","TXN","PANW","SNPS","CDNS","PLTR","SHOP","UBER","ANET","DELL","SMCI","CRWD","SNOW","NET","DDOG","MRVL","ADI"],
  Communication: ["GOOGL","META","NFLX","DIS","CMCSA","T","VZ","TMUS","SPOT","RBLX","EA","WBD"],
  "Consumer Discretionary": ["AMZN","TSLA","HD","MCD","NKE","SBUX","LOW","BKNG","TGT","GM","F","ABNB","LULU","CMG","MAR","RIVN","DASH"],
  "Consumer Staples": ["WMT","COST","PG","KO","PEP","PM","MDLZ","CL","KHC","MNST"],
  Financials: ["JPM","BAC","WFC","GS","MS","C","V","MA","AXP","BLK","SCHW","PYPL","COF","COIN","SOFI"],
  Healthcare: ["UNH","JNJ","LLY","PFE","MRK","ABBV","TMO","ABT","BMY","AMGN","GILD","MRNA","ISRG","VRTX","REGN","CVS","HIMS","BIIB"],
  Energy: ["XOM","CVX","COP","OXY","SLB","EOG","MPC","PSX","DVN","HAL"],
  Industrials: ["BA","CAT","GE","HON","UPS","LMT","RTX","DE","FDX","UNP","DAL","UAL","AAL","GEV"],
  Materials: ["FCX","NEM","LIN","DOW","NUE"],
  "Real Estate": ["AMT","PLD","O"],
  Utilities: ["NEE","DUK","SO","VST"],
};

export const SECTORS = Object.keys(RAW);
export const UNIVERSE: Record<string, string> = {};
for (const [sector, tickers] of Object.entries(RAW)) for (const t of tickers) UNIVERSE[t] = sector;
export const inUniverse = (t: string) => t in UNIVERSE;
export const sectorOf = (t: string) => UNIVERSE[t] ?? "Unknown";
