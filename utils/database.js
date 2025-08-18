const moment = require('moment');
const { google } = require('googleapis');

// Google Sheets設定を直接ここに書く
function getSheets() {
    const auth = new google.auth.GoogleAuth({
        credentials: {
            client_email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
            private_key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        },
        scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });

    return google.sheets({ version: 'v4', auth });
}

// ID で作品を検索
async function findWorkById(workId) {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: '作品管理!A:K',
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 1) return null;

        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            if (parseInt(row[0]) === workId) {
                return {
                    id: parseInt(row[0]),
                    title: row[1],
                    deadline: row[2],
                    theme: row[3],
                    charLimit: row[4],
                    targetChars: parseInt(row[5]) || 0,
                    memo: row[6],
                    createdDate: row[7],
                    completedDate: row[8],
                    status: row[9],
                    totalChars: parseInt(row[10]) || 0,
                    rowIndex: i + 1
                };
            }
        }

        return null;
    } catch (error) {
        console.error('作品検索エラー:', error);
        return null;
    }
}

// 次のIDを取得
async function getNextWorkId() {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: '作品管理!A:A',
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 1) {
            return 1;
        }

        const lastId = parseInt(rows[rows.length - 1][0]) || 0;
        return lastId + 1;

    } catch (error) {
        console.error('ID取得エラー:', error);
        return 1;
    }
}

// utils/database.js の createWorkSheet 関数を修正

async function createWorkSheet(workId, title, targetChars) {
    try {
        console.log(`個別シート作成開始: ${title}`); // デバッグログ
        
        const sheets = getSheets();
        
        // 既存シートがあるか確認
        try {
            const spreadsheet = await sheets.spreadsheets.get({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            });
            
            const existingSheet = spreadsheet.data.sheets.find(sheet => 
                sheet.properties.title === title
            );
            
            if (existingSheet) {
                console.log(`シート「${title}」は既に存在します`); // デバッグログ
                // 既存シートの場合はヘッダーのみ確認・修正
                const response = await sheets.spreadsheets.values.get({
                    spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                    range: `'${title}'!A1:G3`, // 3行まで確認
                });
                
                if (!response.data.values || response.data.values.length < 3) {
                    // ヘッダーが不完全な場合は修正
                    console.log('ヘッダーを修正します'); // デバッグログ
                    const headers = [
                        ['日付', '執筆字数', '累計字数', '進捗率(%)', 'メモ', '進捗種別', '作業時間(分)'],
                        ['', '', '', '', `タイトル: ${title}`, '', ''],
                        ['', '', '', '', `目標字数: ${targetChars}字`, '', '']
                    ];

                    await sheets.spreadsheets.values.update({
                        spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                        range: `'${title}'!A1:G3`, // 3行まで設定
                        valueInputOption: 'RAW',
                        resource: { values: headers }
                    });
                    console.log('ヘッダー修正完了'); // デバッグログ
                }
                return;
            }
        } catch (error) {
            console.log('シート存在確認でエラー、新規作成します:', error.message); // デバッグログ
        }

        // 新しいシートを追加
        console.log('新しいシートを作成します'); // デバッグログ
        await sheets.spreadsheets.batchUpdate({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            resource: {
                requests: [{
                    addSheet: {
                        properties: {
                            title: title,
                            sheetType: 'GRID',
                            gridProperties: {
                                rowCount: 1000,
                                columnCount: 10
                            }
                        }
                    }
                }]
            }
        });
        console.log('シート作成完了'); // デバッグログ

        // ヘッダー行を追加（3行のみ）
        const headers = [
            ['日付', '執筆字数', '累計字数', '進捗率(%)', 'メモ', '進捗種別', '作業時間(分)'],
            ['', '', '', '', `タイトル: ${title}`, '', ''],
            ['', '', '', '', `目標字数: ${targetChars}字`, '', '']
        ];

        await sheets.spreadsheets.values.update({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: `'${title}'!A1:G3`, // 3行まで設定
            valueInputOption: 'RAW',
            resource: { values: headers }
        });
        
        console.log('ヘッダー設定完了'); // デバッグログ

    } catch (error) {
        console.error('個別シート作成エラー:', error);
        throw error;
    }
}

// 統計更新
async function updateStatistics(date, chars, progressType = '執筆') {
    try {
        const sheets = getSheets();
        const yearMonth = moment(date).format('YYYY-MM');

        // 執筆統計シートから該当月のデータを取得
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: '執筆統計!A:G',
        });

        const rows = response.data.values || [];
        let updated = false;

        // 既存データを更新
        for (let i = 1; i < rows.length; i++) {
            if (rows[i][0] === yearMonth) {
                const currentTotal = parseInt(rows[i][1]) || 0;
                const currentDays = parseInt(rows[i][2]) || 0;
                const currentWorkDays = parseInt(rows[i][5]) || 0;
                const currentNonWritingDays = parseInt(rows[i][6]) || 0;

                const newWorkDays = currentWorkDays + 1;
                const newNonWritingDays = chars === 0 ? currentNonWritingDays + 1 : currentNonWritingDays;
                const newWritingDays = chars > 0 ? currentDays + 1 : currentDays;

                await sheets.spreadsheets.values.update({
                    spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                    range: `執筆統計!B${i + 1}:G${i + 1}`,
                    valueInputOption: 'RAW',
                    resource: { 
                        values: [[
                            currentTotal + chars,
                            newWritingDays,
                            newWritingDays > 0 ? Math.round((currentTotal + chars) / newWritingDays) : 0,
                            0,
                            newWorkDays,
                            newNonWritingDays
                        ]]
                    }
                });
                updated = true;
                break;
            }
        }

        // 新規データを追加
        if (!updated) {
            const workDays = 1;
            const nonWritingDays = chars === 0 ? 1 : 0;
            const writingDays = chars > 0 ? 1 : 0;

            await sheets.spreadsheets.values.append({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: '執筆統計!A:G',
                valueInputOption: 'RAW',
                resource: { 
                    values: [[yearMonth, chars, writingDays, chars, 0, workDays, nonWritingDays]]
                }
            });
        }

    } catch (error) {
        console.error('統計更新エラー:', error);
    }
}

// 全進捗データを取得
async function getAllProgressData() {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
        });

        const allData = [];

        for (const sheet of response.data.sheets) {
            const sheetName = sheet.properties.title;

            // 作品管理と執筆統計シートはスキップ
            if (['作品管理', '執筆統計', '作業評価'].includes(sheetName)) continue;
            // 時間記録シートもスキップ
            if (sheetName.endsWith('_時間記録')) continue;

            try {
                const sheetData = await sheets.spreadsheets.values.get({
                    spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                    range: `${sheetName}!A:E`,
                });

                const rows = sheetData.data.values;
                if (!rows || rows.length <= 3) continue; // 修正: 3行以下はスキップ

                // 4行目以降がデータ
                for (let i = 3; i < rows.length; i++) {
                    const row = rows[i];
                    if (row[0] && row[1] && moment(row[0], 'YYYY-MM-DD', true).isValid()) {
                        allData.push({
                            date: row[0],
                            chars: parseInt(row[1]) || 0,
                            work: sheetName
                        });
                    }
                }
            } catch (sheetError) {
                continue;
            }
        }

        return allData.sort((a, b) => moment(a.date).diff(moment(b.date)));

    } catch (error) {
        console.error('全進捗データ取得エラー:', error);
        return [];
    }
}

// 進捗種別付きデータ取得
async function getAllProgressDataWithTypes() {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
        });

        const allData = [];

        for (const sheet of response.data.sheets) {
            const sheetName = sheet.properties.title;

            // 管理シートはスキップ
            if (['作品管理', '執筆統計', '作業評価'].includes(sheetName)) continue;
            // 時間記録シートもスキップ
            if (sheetName.endsWith('_時間記録')) continue;

            try {
                const sheetData = await sheets.spreadsheets.values.get({
                    spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                    range: `${sheetName}!A:F`,
                });

                const rows = sheetData.data.values;
                if (!rows || rows.length <= 3) continue; // 修正: 3行以下はスキップ

                // 4行目以降がデータ
                for (let i = 3; i < rows.length; i++) {
                    const row = rows[i];
                    if (row[0] && moment(row[0], 'YYYY-MM-DD', true).isValid()) {
                        allData.push({
                            date: row[0],
                            chars: parseInt(row[1]) || 0,
                            work: sheetName,
                            progressType: row[5] || '執筆' // F列から進捗種別取得
                        });
                    }
                }
            } catch (sheetError) {
                continue;
            }
        }

        return allData.sort((a, b) => moment(a.date).diff(moment(b.date)));

    } catch (error) {
        console.error('進捗種別付きデータ取得エラー:', error);
        return [];
    }
}

// 作品進捗データを取得
async function getWorkProgressData(workTitle) {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: `${workTitle}!A:E`,
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 3) return []; // 修正: 3行以下は空配列

        const progressData = [];
        for (let i = 3; i < rows.length; i++) { // 修正: 4行目以降からデータ
            const row = rows[i];
            if (row[0] && row[1] && moment(row[0], 'YYYY-MM-DD', true).isValid()) {
                progressData.push({
                    date: row[0],
                    chars: parseInt(row[1]) || 0
                });
            }
        }

        return progressData;

    } catch (error) {
        console.error('作品進捗データ取得エラー:', error);
        return [];
    }
}

// 作品統計を取得
async function getWorksStatistics(startDate, endDate) {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: '作品管理!A:K',
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 1) {
            return { activeWorks: 0, completedWorks: 0 };
        }

        let activeWorks = 0;
        let completedWorks = 0;

        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            const status = row[9];
            const completedDate = row[8];

            if (status === '着手中') {
                activeWorks++;
            } else if (status === '完了' && completedDate) {
                const completed = moment(completedDate, 'YYYY-MM-DD');
                if (completed.isBetween(startDate, endDate, 'day', '[]')) {
                    completedWorks++;
                }
            }
        }

        return { activeWorks, completedWorks };

    } catch (error) {
        console.error('作品統計取得エラー:', error);
        return { activeWorks: 0, completedWorks: 0 };
    }
}

// 進捗種別付きデータ取得
async function getAllProgressDataWithTypes() {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
        });

        const allData = [];

        for (const sheet of response.data.sheets) {
            const sheetName = sheet.properties.title;

            // 管理シートはスキップ
            if (['作品管理', '執筆統計', '作業評価'].includes(sheetName)) continue;

            try {
                const sheetData = await sheets.spreadsheets.values.get({
                    spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                    range: `${sheetName}!A:F`,
                });

                const rows = sheetData.data.values;
                if (!rows || rows.length <= 4) continue;

                // 5行目以降がデータ
                for (let i = 4; i < rows.length; i++) {
                    const row = rows[i];
                    if (row[0] && moment(row[0], 'YYYY-MM-DD', true).isValid()) {
                        allData.push({
                            date: row[0],
                            chars: parseInt(row[1]) || 0,
                            work: sheetName,
                            progressType: row[5] || '執筆' // F列から進捗種別取得
                        });
                    }
                }
            } catch (sheetError) {
                continue;
            }
        }

        return allData.sort((a, b) => moment(a.date).diff(moment(b.date)));

    } catch (error) {
        console.error('進捗種別付きデータ取得エラー:', error);
        return [];
    }
}

// 作品進捗データを取得
async function getWorkProgressData(workTitle) {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: `${workTitle}!A:E`,
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 4) return [];

        const progressData = [];
        for (let i = 4; i < rows.length; i++) {
            const row = rows[i];
            if (row[0] && row[1] && moment(row[0], 'YYYY-MM-DD', true).isValid()) {
                progressData.push({
                    date: row[0],
                    chars: parseInt(row[1]) || 0
                });
            }
        }

        return progressData;

    } catch (error) {
        console.error('作品進捗データ取得エラー:', error);
        return [];
    }
}

// 作品の時間記録データを取得
async function getWorkTimeData(workTitle, startDate = null, endDate = null) {
    try {
        const sheets = getSheets();
        const timeSheetName = `${workTitle}_時間記録`;
        
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: `${timeSheetName}!A:D`,
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 1) return [];

        const timeData = [];
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            if (row[0] && moment(row[0], 'YYYY-MM-DD', true).isValid()) {
                const date = moment(row[0]);
                
                // 期間フィルタリング
                if (startDate && endDate) {
                    if (!date.isBetween(startDate, endDate, null, '[]')) {
                        continue;
                    }
                }

                timeData.push({
                    date: row[0],
                    timeMinutes: parseInt(row[1]) || 0,
                    workContent: row[2] || '',
                    totalTime: parseInt(row[3]) || 0
                });
            }
        }

        return timeData;

    } catch (error) {
        console.error('時間記録データ取得エラー:', error);
        return [];
    }
}

// 全作品の時間記録データを取得
async function getAllTimeData(startDate = null, endDate = null) {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
        });

        const allTimeData = [];

        for (const sheet of response.data.sheets) {
            const sheetName = sheet.properties.title;

            // 時間記録シートのみを対象
            if (!sheetName.endsWith('_時間記録')) continue;

            const workTitle = sheetName.replace('_時間記録', '');

            try {
                const timeData = await getWorkTimeData(workTitle, startDate, endDate);
                timeData.forEach(data => {
                    allTimeData.push({
                        ...data,
                        work: workTitle
                    });
                });
            } catch (sheetError) {
                continue;
            }
        }

        return allTimeData.sort((a, b) => moment(a.date).diff(moment(b.date)));

    } catch (error) {
        console.error('全時間記録データ取得エラー:', error);
        return [];
    }
}

// 作品の詳細進捗データ取得（時間情報含む）
async function getWorkDetailedProgress(workId) {
    try {
        const workData = await findWorkById(workId);
        if (!workData) return null;

        const progressData = await getWorkProgressData(workData.title);
        const timeData = await getWorkTimeData(workData.title);

        // 日付でマージ
        const mergedData = {};
        
        progressData.forEach(progress => {
            mergedData[progress.date] = {
                ...progress,
                timeMinutes: 0,
                workContent: ''
            };
        });

        timeData.forEach(time => {
            if (mergedData[time.date]) {
                mergedData[time.date].timeMinutes = time.timeMinutes;
                mergedData[time.date].workContent = time.workContent;
            } else {
                mergedData[time.date] = {
                    date: time.date,
                    chars: 0,
                    timeMinutes: time.timeMinutes,
                    workContent: time.workContent
                };
            }
        });

        return {
            work: workData,
            dailyData: Object.values(mergedData).sort((a, b) => moment(a.date).diff(moment(b.date)))
        };

    } catch (error) {
        console.error('詳細進捗データ取得エラー:', error);
        return null;
    }
}

// 作品一覧を取得（簡易版）
async function getAllWorks() {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: '作品管理!A:K',
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 1) return [];

        const works = [];
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            works.push({
                id: parseInt(row[0]),
                title: row[1],
                deadline: row[2],
                theme: row[3],
                charLimit: row[4],
                targetChars: parseInt(row[5]) || 0,
                memo: row[6],
                createdDate: row[7],
                completedDate: row[8],
                status: row[9],
                totalChars: parseInt(row[10]) || 0,
                rowIndex: i + 1
            });
        }

        return works;

    } catch (error) {
        console.error('作品一覧取得エラー:', error);
        return [];
    }
}

module.exports = {
    findWorkById,
    getNextWorkId,
    createWorkSheet,
    updateStatistics,
    getAllProgressData,
    getWorksStatistics,
    getAllProgressDataWithTypes,
    getWorkProgressData,
    getWorkTimeData,         // 新機能
    getAllTimeData,          // 新機能
    getWorkDetailedProgress, // 新機能
    getAllWorks
};
