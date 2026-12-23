const DECEMBER = 11;
const CHRISTMAS_EVE = 24;
const BOXING_DAY = 26;

export function isSnowDay(date: Date): boolean {
	return (
		date.getMonth() === DECEMBER && date.getDate() >= CHRISTMAS_EVE && date.getDate() <= BOXING_DAY
	);
}
