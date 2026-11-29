const keywords = new Set(`SELECT FROM WHERE AS WITH RECURSIVE DISTINCT ALL ON JOIN INNER LEFT RIGHT FULL OUTER CROSS USING GROUP BY HAVING QUALIFY ORDER ASC DESC NULLS FIRST LAST LIMIT OFFSET FETCH ONLY UNION INTERSECT EXCEPT OVER PARTITION ROWS RANGE GROUPS BETWEEN AND OR NOT IN IS LIKE ILIKE SIMILAR EXISTS CASE WHEN THEN ELSE END NULL TRUE FALSE CURRENT ROW UNBOUNDED PRECEDING FOLLOWING EXCLUDE TIES FILTER WITHIN WINDOW VALUES INSERT INTO UPDATE SET DELETE CREATE REPLACE TABLE VIEW DROP ALTER IF CAST TRY_CAST INTERVAL DATE TIME TIMESTAMP TIMESTAMPTZ BOOLEAN INTEGER BIGINT SMALLINT DOUBLE FLOAT DECIMAL VARCHAR TEXT INT REAL NUMERIC`.split(/\s+/));
export type SqlToken = {text: string; kind: 'keyword' | 'function' | 'string' | 'identifier' | 'comment' | 'number' | 'operator' | 'plain'};

// Lexical colouring only: incomplete SQL stays editable and DuckDB remains the validator.
// Preserve every character and render tokens as text nodes, never HTML.
export function highlightSql(sql: string): SqlToken[] {
  const pattern = /--[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|(?<dollar>\$(?:[A-Za-z_]\w*)?\$)[\s\S]*?(?:\k<dollar>|$)|'(?:''|[^'])*(?:'|$)|"(?:""|[^"])*(?:"|$)|\b\d+(?:\.\d*)?(?:[eE][+-]?\d+)?\b|[A-Za-z_][\w$]*|[+*/%<>=!|~:^?-]+|\s+|[^\s]/g;
  return Array.from(sql.matchAll(pattern), match => {
    const text = match[0];
    let kind: SqlToken['kind'] = 'plain';
    if (text.startsWith('--') || text.startsWith('/*')) kind = 'comment';
    else if (text.startsWith("'") || match.groups?.dollar) kind = 'string';
    else if (text.startsWith('"')) kind = 'identifier';
    else if (/^\d/.test(text)) kind = 'number';
    else if (keywords.has(text.toUpperCase())) kind = 'keyword';
    else if (/^[A-Za-z_]/.test(text) && /^\s*\(/.test(sql.slice(match.index! + text.length))) kind = 'function';
    else if (/^[+*/%<>=!|~:^?-]+$/.test(text)) kind = 'operator';
    return {text,kind};
  });
}
