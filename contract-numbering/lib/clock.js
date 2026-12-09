
function yearOf(epochMs, timeZone) {
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        era: 'short'
    });
    const parts = formatter.formatToParts(new Date(epochMs));
    const yearPart = parts.find((part) => part.type === 'year');
    const eraPart = parts.find((part) => part.type === 'era');
    const year = Number(yearPart.value);
    if (eraPart && /^BC/i.test(eraPart.value)) {
        return -year;
    }
    return year;
}

function createClock(options) {
    const settings = Object.assign({
        now: () => Date.now(),
        timeZone: 'Asia/Shanghai'
    }, options || {});
    return {
        now: settings.now,
        timeZone: settings.timeZone,
        currentYear() {
            return yearOf(settings.now(), settings.timeZone);
        }
    };
}

module.exports = { yearOf, createClock };
