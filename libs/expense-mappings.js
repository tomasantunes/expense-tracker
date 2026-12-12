var fs = require('fs');
var path = require('path');

const MAPPINGS_FILE = path.join(__dirname, '..', 'data', 'expense-mappings.json');
const FIELDS = ['category', 'class', 'unit', 'sub_category'];

// Serialise writes so two simultaneous requests can't overwrite each other.
let writeQueue = Promise.resolve();

function clean(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function normaliseMapping(mapping) {
    const result = {
        category: clean(mapping && mapping.category),
        class: clean(mapping && mapping.class),
        unit: clean(mapping && mapping.unit)
    };
    const subCategory = clean(mapping && mapping.sub_category);
    if (subCategory) {
        result.sub_category = subCategory;
    }
    return result;
}

function sameKey(a, b) {
    return ['category', 'class', 'unit'].every(field =>
        (a[field] || '').toLowerCase() === (b[field] || '').toLowerCase()
    );
}

async function readMappings() {
    try {
        const content = await fs.promises.readFile(MAPPINGS_FILE, 'utf8');
        const data = JSON.parse(content);
        if (!Array.isArray(data)) {
            throw new Error('expense-mappings.json must contain an array');
        }
        return data.map(normaliseMapping);
    } catch (err) {
        if (err.code === 'ENOENT') {
            return [];
        }
        throw err;
    }
}

async function writeMappings(mappings) {
    const sorted = mappings.map(normaliseMapping).sort((a, b) =>
        a.category.localeCompare(b.category) ||
        a.class.localeCompare(b.class) ||
        a.unit.localeCompare(b.unit)
    );
    const tmpFile = MAPPINGS_FILE + '.tmp';
    await fs.promises.mkdir(path.dirname(MAPPINGS_FILE), { recursive: true });
    await fs.promises.writeFile(tmpFile, JSON.stringify(sorted, null, 2) + '\n', 'utf8');
    await fs.promises.rename(tmpFile, MAPPINGS_FILE);
    return sorted;
}

// Run a read-modify-write on the mappings file, one at a time.
function updateMappings(updater) {
    const run = writeQueue.then(async () => {
        const mappings = await readMappings();
        const updated = await updater(mappings);
        return writeMappings(updated);
    });
    writeQueue = run.catch(() => {});
    return run;
}

module.exports = {
    FIELDS,
    MAPPINGS_FILE,
    normaliseMapping,
    sameKey,
    readMappings,
    writeMappings,
    updateMappings,
    default: {
        FIELDS,
        MAPPINGS_FILE,
        normaliseMapping,
        sameKey,
        readMappings,
        writeMappings,
        updateMappings
    }
};
