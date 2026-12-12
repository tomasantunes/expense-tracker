var database = require('../libs/database');

var { con2 } = database.getMySQLConnections();

// Field mapping between data/expense-mappings.json and MySQL:
//   category     -> expense_categories.name
//   class        -> budget_items.category
//   unit         -> budget_sub_items.unit
//   sub_category -> budget_sub_items.name

let parentColumnPromise = null;

// Finds the column in budget_sub_items that points to budget_items
// (foreign key if declared, otherwise a column named budget_item_id / item_id).
function getSubItemParentColumn() {
    if (!parentColumnPromise) {
        parentColumnPromise = (async () => {
            const [fkRows] = await con2.query(
                `SELECT COLUMN_NAME AS col FROM information_schema.KEY_COLUMN_USAGE
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'budget_sub_items'
                   AND REFERENCED_TABLE_NAME = 'budget_items' LIMIT 1`
            );
            if (fkRows.length) {
                return fkRows[0].col;
            }
            const [colRows] = await con2.query(
                `SELECT COLUMN_NAME AS col FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'budget_sub_items'
                   AND COLUMN_NAME IN ('budget_item_id', 'item_id', 'budget_items_id')
                 ORDER BY FIELD(COLUMN_NAME, 'budget_item_id', 'item_id', 'budget_items_id') LIMIT 1`
            );
            return colRows.length ? colRows[0].col : null;
        })().catch(err => {
            parentColumnPromise = null;
            throw err;
        });
    }
    return parentColumnPromise;
}

async function classExists(className, db = con2) {
    const [rows] = await db.query('SELECT id FROM budget_items WHERE category = ? LIMIT 1', [className]);
    return rows.length > 0;
}

async function unitExists(unit, db = con2) {
    const [rows] = await db.query('SELECT id FROM budget_sub_items WHERE unit = ? LIMIT 1', [unit]);
    return rows.length > 0;
}

// Returns null when class and unit both exist in the budget, otherwise an error message.
async function validateClassAndUnit(className, unit, db = con2) {
    const [hasClass, hasUnit] = await Promise.all([classExists(className, db), unitExists(unit, db)]);
    if (!hasClass && !hasUnit) return `Class "${className}" and unit "${unit}" do not exist in the budget.`;
    if (!hasClass) return `Class "${className}" does not exist in the budget.`;
    if (!hasUnit) return `Unit "${unit}" does not exist in the budget.`;
    return null;
}

async function ensureBudgetItem(className, db) {
    const [rows] = await db.query('SELECT id FROM budget_items WHERE category = ? ORDER BY id LIMIT 1', [className]);
    if (rows.length) {
        return { id: rows[0].id, created: false };
    }
    const [result] = await db.query('INSERT INTO budget_items (category) VALUES (?)', [className]);
    return { id: result.insertId, created: true };
}

async function ensureBudgetSubItem(budgetItemId, name, unit, db) {
    const parentColumn = await getSubItemParentColumn();
    let rows;

    if (parentColumn) {
        [rows] = await db.query(
            'SELECT id, unit FROM budget_sub_items WHERE ?? = ? AND name = ? LIMIT 1',
            [parentColumn, budgetItemId, name]
        );
    } else {
        [rows] = await db.query('SELECT id, unit FROM budget_sub_items WHERE name = ? LIMIT 1', [name]);
    }

    if (rows.length) {
        if ((rows[0].unit || '').toLowerCase() !== unit.toLowerCase()) {
            const err = new Error(`Sub category "${name}" already exists in the budget with unit "${rows[0].unit}".`);
            err.userFacing = true;
            throw err;
        }
        return { id: rows[0].id, created: false };
    }

    let result;
    if (parentColumn) {
        [result] = await db.query(
            'INSERT INTO budget_sub_items (??, name, unit) VALUES (?, ?, ?)',
            [parentColumn, budgetItemId, name, unit]
        );
    } else {
        [result] = await db.query('INSERT INTO budget_sub_items (name, unit) VALUES (?, ?)', [name, unit]);
    }
    return { id: result.insertId, created: true };
}

module.exports = {
    getSubItemParentColumn,
    classExists,
    unitExists,
    validateClassAndUnit,
    ensureBudgetItem,
    ensureBudgetSubItem,
    default: {
        getSubItemParentColumn,
        classExists,
        unitExists,
        validateClassAndUnit,
        ensureBudgetItem,
        ensureBudgetSubItem
    }
};
