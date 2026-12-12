var express = require('express');
var router = express.Router();
var database = require('../libs/database');
var categories = require('../libs/categories');
var budget = require('../libs/budget');
var expenseMappings = require('../libs/expense-mappings');
var secretConfig = require('../secret-config');

var { con, con2 } = database.getMySQLConnections();

function userError(message) {
  const err = new Error(message);
  err.userFacing = true;
  return err;
}

function errorMessage(err, fallback) {
  if (err && err.userFacing) return err.message;
  if (err && err.sqlMessage) return fallback + ' (' + err.sqlMessage + ')';
  return fallback;
}
// Expects the format sent by the datetime picker: YYYY-MM-DD HH:MM:SS
function isValidDateTime(value) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
    return false;
  }

  // Dates like 2026-02-31 are either invalid or roll over to another day
  const date = new Date(value.replace(' ', 'T') + 'Z');
  return !isNaN(date) && date.toISOString().slice(0, 19).replace('T', ' ') === value;
}

router.get('/login', (req, res) => {
  var token = req.query.token;
  if (token === secretConfig.LOGIN_TOKEN) {
    req.session.isLoggedIn = true;
    res.redirect('/');
  } else {
    res.status(401).send('Invalid Authorization');
  }
});

router.get('/', function(req, res, next) {
  if (!req.session.isLoggedIn) {
    return res.status(401).send('Invalid Authorization');
  }
  res.render('index', { fullMode: false });
});

router.get('/full-mode', function(req, res, next) {
  if (!req.session.isLoggedIn) {
    return res.status(401).send('Invalid Authorization');
  }
  res.render('index', { fullMode: true });
});

router.post('/add-expense', async (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.render('add-expense', { message: 'Invalid Authorization' });
  }

  var { amount, category_id, category_name, class: expenseClass, unit, created_at } = req.body;
  category_name = (category_name || '').trim();
  expenseClass = (expenseClass || '').trim();
  unit = (unit || '').trim();

  if (!amount) {
    return res.render('add-expense', { message: 'Amount is required' });
  }

  if (!category_name) {
    return res.render('add-expense', { message: 'Category is required' });
  }

  if (!expenseClass || !unit) {
    return res.render('add-expense', { message: 'Class and unit are required' });
  }

  // Only sent by Full Mode, otherwise the database sets the current date
  if (created_at !== undefined && !isValidDateTime(created_at)) {
    return res.render('add-expense', { message: 'A valid date and time is required' });
  }

  try {
    const budgetError = await budget.validateClassAndUnit(expenseClass, unit);
    if (budgetError) {
      return res.render('add-expense', { message: budgetError });
    }

    const categoryId = await categories.checksertCategory(category_name);

  let query = 'INSERT INTO expense_tracker (amount, category_id, `class`, unit) VALUES (?, ?, ?, ?)';
  const params = [amount, category_id, expenseClass, unit];

  if (created_at !== undefined) {
    query = 'INSERT INTO expense_tracker (amount, category_id, `class`, unit, created_at) VALUES (?, ?, ?, ?, ?)';
    params.push(created_at);
  }

  con.query(query, params, (err, result) => {
    if (err) {
      console.log('Error inserting expense:', err);
      return res.render('add-expense', { message: 'Error adding expense to database.' });
    }

    res.render('add-expense', { message: 'Expense added successfully!' });
  } catch (err) {
    console.log('Error adding expense:', err);
    res.render('add-expense', { message: 'Error adding expense to database.' });
  }
});

router.post('/edit-expense', async (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.json({ status: "NOK", error: 'Invalid Authorization' });
  }

  var { id, amount, category_name, class: expenseClass, unit, created_at } = req.body;
  category_name = (category_name || '').trim();
  expenseClass = (expenseClass || '').trim();
  unit = (unit || '').trim();

  if (!id || !amount) {
    return res.json({ status: "NOK", error: 'ID and Amount are required' });
  }

  if (!category_name) {
    return res.json({ status: "NOK", error: 'Category is required' });
  }

  if (!expenseClass || !unit) {
    return res.json({ status: "NOK", error: 'Class and unit are required' });
  }

  if (!isValidDateTime(created_at)) {
    return res.json({ status: "NOK", error: 'A valid date and time is required' });
  }

  try {
    const budgetError = await budget.validateClassAndUnit(expenseClass, unit);
    if (budgetError) {
      return res.json({ status: "NOK", error: budgetError });
    }

    const categoryId = await categories.checksertCategory(category_name);

    const query = 'UPDATE expense_tracker SET amount = ?, category_id = ?, `class` = ?, unit = ? WHERE id = ?';
    await con2.query(query, [amount, categoryId, expenseClass, unit, id]);
    res.json({ status: "OK", message: 'Expense updated successfully!' });
  } catch (err) {
    console.log('Error updating expense:', err);
    res.json({ status: "NOK", error: 'Error updating expense in database.' });
  }
});

router.post('/delete-expense', (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.json({ status: "NOK", error: 'Invalid Authorization' });
  }

  var { id } = req.body;

  if (!id) {
    return res.json({ status: "NOK", error: 'ID is required' });
  }

  const query = 'DELETE FROM expense_tracker WHERE id = ?';
  con.query(query, [id], (err, result) => {
    if (err) {
      console.log('Error deleting expense:', err);
      return res.json({ status: "NOK", error: 'Error deleting expense from database.' });
    }

    res.json({ status: "OK", message: 'Expense deleted successfully!' });
  });
});

router.get('/get-categories', (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.json({ status: "NOK", error: 'Invalid Authorization' });
  }

  const query = 'SELECT id, name FROM expense_categories ORDER BY name ASC';

  con.query(query, (err, result) => {
    if (err) {
      console.log('Error fetching categories:', err);
      return res.json({ status: "NOK", error: 'Error fetching categories from database.' });
    }

    res.json({ status: "OK", data: result });
  });
});

router.get('/get-budget-options', async (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.json({ status: "NOK", error: 'Invalid Authorization' });
  }

  try {
    const [[classes], [units], [subItems]] = await Promise.all([
      con2.query('SELECT DISTINCT category AS class FROM budget_items ORDER BY class ASC'),
      con2.query('SELECT DISTINCT unit FROM budget_sub_items ORDER BY unit ASC'),
      con2.query('SELECT DISTINCT name, unit FROM budget_sub_items ORDER BY name ASC')
    ]);

    res.json({
      status: "OK",
      data: {
        classes: classes.filter(row => row.class != null),
        units: units.filter(row => row.unit != null),
        sub_items: subItems.filter(row => row.name != null)
      }
    });
  } catch (err) {
    console.log('Error fetching budget options:', err);
    res.json({ status: "NOK", error: 'Error fetching classes and units from database.' });
  }
});

router.get('/list-expenses', (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.send('Invalid Authorization');
  }

  const query = `
    SELECT e.id, e.amount, e.category_id, c.name AS category_name, e.\`class\`, e.unit, e.created_at
    FROM expense_tracker e
    JOIN expense_categories c ON e.category_id = c.id
    ORDER BY e.created_at DESC
  `;

  con.query(query, (err, result) => {
    if (err) {
      console.log('Error fetching expenses:', err);
      return res.send('Error fetching expenses from database.');
    }

    res.render('list-expenses', { expenses: result });
  });
});

/* ------------------------------------------------------------------ */
/* Expense mappings (data/expense-mappings.json)                       */
/*   category     -> expense_categories.name                           */
/*   class        -> budget_items.category                             */
/*   unit         -> budget_sub_items.unit                             */
/*   sub_category -> budget_sub_items.name                             */
/* ------------------------------------------------------------------ */

router.get('/expense-mappings', (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.status(401).send('Invalid Authorization');
  }
  res.render('expense-mappings');
});

router.get('/get-expense-mappings', async (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.json({ status: "NOK", error: 'Invalid Authorization' });
  }

  try {
    const data = await expenseMappings.readMappings();
    res.json({ status: "OK", data });
  } catch (err) {
    console.log('Error reading expense mappings:', err);
    res.json({ status: "NOK", error: 'Error reading data/expense-mappings.json.' });
  }
});

// Creates (no "original") or updates (with "original") a mapping.
// Also makes sure the category exists in expense_categories, the class exists
// in budget_items and, when a sub category is given, creates the budget_sub_item.
router.post('/save-expense-mapping', async (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.json({ status: "NOK", error: 'Invalid Authorization' });
  }

  const mapping = expenseMappings.normaliseMapping(req.body);
  const original = req.body.original ? expenseMappings.normaliseMapping(req.body.original) : null;

  if (!mapping.category || !mapping.class || !mapping.unit) {
    return res.json({ status: "NOK", error: 'Category, Class and Unit are required.' });
  }

  let connection;
  const changes = [];

  try {
    // Check the mapping file first so we don't touch the database for an invalid request.
    const current = await expenseMappings.readMappings();
    const originalIndex = original ? current.findIndex(m => expenseMappings.sameKey(m, original)) : -1;
    if (original && originalIndex === -1) {
      throw userError('The mapping you are editing no longer exists. Reload the page.');
    }
    if (current.some((m, i) => i !== originalIndex && expenseMappings.sameKey(m, mapping))) {
      throw userError('This Category / Class / Unit mapping already exists.');
    }

    connection = await con2.getConnection();
    await connection.beginTransaction();

    // expense_categories.name <- category
    const [catRows] = await connection.query('SELECT id FROM expense_categories WHERE name = ? LIMIT 1', [mapping.category]);
    if (!catRows.length) {
      await categories.checksertCategory(mapping.category, connection);
      changes.push(`Created category "${mapping.category}".`);
    }

    // budget_items.category <- class
    const item = await budget.ensureBudgetItem(mapping.class, connection);
    if (item.created) {
      changes.push(`Created budget item "${mapping.class}".`);
    }

    // budget_sub_items.name / unit <- sub_category / unit
    if (mapping.sub_category) {
      const subItem = await budget.ensureBudgetSubItem(item.id, mapping.sub_category, mapping.unit, connection);
      if (subItem.created) {
        changes.push(`Created budget sub item "${mapping.sub_category}" (${mapping.unit}).`);
      }
    } else if (!(await budget.unitExists(mapping.unit, connection))) {
      throw userError(`Unit "${mapping.unit}" does not exist in the budget. Fill in a Sub Category to create a budget sub item with this unit.`);
    }

    await connection.commit();
    connection.release();
    connection = null;

    const data = await expenseMappings.updateMappings(mappings => {
      const index = original ? mappings.findIndex(m => expenseMappings.sameKey(m, original)) : -1;
      if (index >= 0) {
        mappings[index] = mapping;
      } else if (!mappings.some(m => expenseMappings.sameKey(m, mapping))) {
        mappings.push(mapping);
      }
      return mappings;
    });

    changes.unshift(original ? 'Mapping updated.' : 'Mapping added.');
    res.json({ status: "OK", message: changes.join(' '), data });
  } catch (err) {
    if (connection) {
      await connection.rollback().catch(() => {});
      connection.release();
    }
    if (!err.userFacing) console.log('Error saving expense mapping:', err);
    res.json({ status: "NOK", error: errorMessage(err, 'Error saving mapping.') });
  }
});

router.post('/delete-expense-mapping', async (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.json({ status: "NOK", error: 'Invalid Authorization' });
  }

  const original = expenseMappings.normaliseMapping(req.body.original || req.body);
  if (!original.category || !original.class || !original.unit) {
    return res.json({ status: "NOK", error: 'Category, Class and Unit are required.' });
  }

  try {
    let found = false;
    const data = await expenseMappings.updateMappings(mappings => {
      const filtered = mappings.filter(m => !expenseMappings.sameKey(m, original));
      found = filtered.length !== mappings.length;
      return filtered;
    });

    if (!found) {
      return res.json({ status: "NOK", error: 'Mapping not found. Reload the page.' });
    }
    res.json({ status: "OK", message: 'Mapping deleted.', data });
  } catch (err) {
    console.log('Error deleting expense mapping:', err);
    res.json({ status: "NOK", error: 'Error deleting mapping.' });
  }
});

/* ------------------------------------------------------------------ */
/* Categories (expense_categories)                                     */
/* ------------------------------------------------------------------ */

router.get('/get-category-list', async (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.json({ status: "NOK", error: 'Invalid Authorization' });
  }

  try {
    const [rows] = await con2.query(`
      SELECT c.id, c.name, COUNT(e.id) AS expense_count
      FROM expense_categories c
      LEFT JOIN expense_tracker e ON e.category_id = c.id
      GROUP BY c.id, c.name
      ORDER BY c.name ASC
    `);
    const mappings = await expenseMappings.readMappings();
    const data = rows.map(row => ({
      id: row.id,
      name: row.name,
      expense_count: Number(row.expense_count),
      mapping_count: mappings.filter(m => m.category.toLowerCase() === String(row.name).toLowerCase()).length
    }));
    res.json({ status: "OK", data });
  } catch (err) {
    console.log('Error fetching category list:', err);
    res.json({ status: "NOK", error: 'Error fetching categories from database.' });
  }
});

// Creates (no id) or renames (with id) a category. Renames are applied to the mappings file too.
router.post('/save-category', async (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.json({ status: "NOK", error: 'Invalid Authorization' });
  }

  const id = req.body.id ? Number(req.body.id) : null;
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';

  if (!name) {
    return res.json({ status: "NOK", error: 'Category name is required.' });
  }

  try {
    const [existing] = await con2.query('SELECT id, name FROM expense_categories WHERE name = ?', [name]);

    if (!id) {
      if (existing.length) {
        throw userError(`Category "${existing[0].name}" already exists.`);
      }
      await con2.query('INSERT INTO expense_categories (name) VALUES (?)', [name]);
      return res.json({ status: "OK", message: `Category "${name}" added.` });
    }

    const [rows] = await con2.query('SELECT id, name FROM expense_categories WHERE id = ?', [id]);
    if (!rows.length) {
      throw userError('Category not found. Reload the page.');
    }
    const oldName = rows[0].name;
    if (existing.some(row => row.id !== id)) {
      throw userError(`Another category is already called "${name}".`);
    }

    await con2.query('UPDATE expense_categories SET name = ? WHERE id = ?', [name, id]);

    let renamedMappings = 0;
    await expenseMappings.updateMappings(mappings => mappings.map(m => {
      if (m.category.toLowerCase() === String(oldName).toLowerCase()) {
        renamedMappings++;
        return Object.assign({}, m, { category: name });
      }
      return m;
    }));

    let message = `Category renamed to "${name}".`;
    if (renamedMappings) message += ` Updated ${renamedMappings} mapping(s).`;
    res.json({ status: "OK", message });
  } catch (err) {
    if (!err.userFacing) console.log('Error saving category:', err);
    res.json({ status: "NOK", error: errorMessage(err, 'Error saving category.') });
  }
});

// Deletes a category only when no expense and no mapping uses it.
router.post('/delete-category', async (req, res) => {
  if (!req.session.isLoggedIn) {
    return res.json({ status: "NOK", error: 'Invalid Authorization' });
  }

  const id = Number(req.body.id);
  if (!id) {
    return res.json({ status: "NOK", error: 'Category ID is required.' });
  }

  try {
    const [rows] = await con2.query('SELECT id, name FROM expense_categories WHERE id = ?', [id]);
    if (!rows.length) {
      throw userError('Category not found. Reload the page.');
    }
    const name = rows[0].name;

    const [[usage]] = await con2.query('SELECT COUNT(*) AS total FROM expense_tracker WHERE category_id = ?', [id]);
    if (Number(usage.total) > 0) {
      throw userError(`"${name}" is used by ${usage.total} expense(s) and can't be deleted. Rename it or move those expenses first.`);
    }

    const mappings = await expenseMappings.readMappings();
    const mappingCount = mappings.filter(m => m.category.toLowerCase() === String(name).toLowerCase()).length;
    if (mappingCount > 0) {
      throw userError(`"${name}" is used by ${mappingCount} mapping(s). Delete those mappings first.`);
    }

    await con2.query('DELETE FROM expense_categories WHERE id = ?', [id]);
    res.json({ status: "OK", message: `Category "${name}" deleted.` });
  } catch (err) {
    if (!err.userFacing) console.log('Error deleting category:', err);
    res.json({ status: "NOK", error: errorMessage(err, 'Error deleting category.') });
  }
});

module.exports = router;
