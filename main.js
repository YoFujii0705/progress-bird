require('dotenv').config();
const { Client, GatewayIntentBits, REST, Routes } = require('discord.js');
const { commands } = require('./commands');
const { handleInteraction } = require('./handlers');
const { setupCronJobs } = require('./scheduler');

// Discord Client作成
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
    ]
});

// Bot起動時の処理
client.once('ready', async () => {
    console.log(`✅ ${client.user.tag} が起動しました！`);

    // スラッシュコマンドを登録
    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

    try {
        console.log('スラッシュコマンドを登録中...');

        await rest.put(
            Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
            { body: commands },
        );

        console.log('✅ スラッシュコマンドの登録が完了しました！');
    } catch (error) {
        console.error('❌ コマンド登録エラー:', error);
    }

    // 定期実行タスクの設定
    setupCronJobs(client);
});

// インタラクション処理
client.on('interactionCreate', async interaction => {
    try {
        // オートコンプリート処理
        if (interaction.isAutocomplete()) {
            const command = interaction.commandName;
            const focusedOption = interaction.options.getFocused(true);

            if (focusedOption.name === '作品') {
                try {
                    const { getAllWorks } = require('./utils/database');
                    const allWorks = await getAllWorks();
                    
                    let filteredWorks = [];
                    
                    // コマンドに応じてフィルタリング
                    switch (command) {
                        case '進捗報告':
                        case '進捗履歴':
                        case '時間記録':
                        case '進捗グラフ':
                        case 'ペース分析':
                        case '作業評価':
                            filteredWorks = allWorks.filter(work => work.status === '着手中');
                            break;
                        case 'ステータス変更':
                            filteredWorks = allWorks;
                            break;
                        case '時間統計':
                            filteredWorks = allWorks.filter(work => work.status === '着手中');
                            break;
                        default:
                            filteredWorks = allWorks.filter(work => work.status === '着手中');
                    }

                    // 入力値でフィルタ（部分一致）
                    const filtered = filteredWorks.filter(work => 
                        work.title.toLowerCase().includes(focusedOption.value.toLowerCase())
                    ).slice(0, 25);

                    const choices = filtered.map(work => ({
                        name: `${work.title} (ID:${work.id})`,
                        value: work.id.toString()
                    }));

                    await interaction.respond(choices);
                } catch (error) {
                    console.error('オートコンプリート処理エラー:', error);
                    await interaction.respond([]);
                }
            }
            return; // オートコンプリート処理完了、ここで終了
        }

        // スラッシュコマンド処理
        if (!interaction.isChatInputCommand()) return;

        // handleInteractionを呼び出すだけ（エラーハンドリングは向こうに任せる）
        await handleInteraction(interaction);

    } catch (mainError) {
        // 予期しないエラーのみログ出力（通常のコマンドエラーは除く）
        console.error('予期しないメインエラー:', mainError);
    }
});

// スラッシュコマンドの処理 - ここが重要！
client.on('interactionCreate', async interaction => {
    if (!interaction.isChatInputCommand()) return;

    try {
        await handleInteraction(interaction);
    } catch (error) {
        console.error('インタラクション処理エラー:', error);

        // ここでephemeralが使われている可能性が高い
        const errorReply = { 
            content: 'コマンドの実行中にエラーが発生しました。' 
            // ephemeral: true を削除
        };

        try {
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp(errorReply);
            } else {
                await interaction.reply(errorReply);
            }
        } catch (followUpError) {
            console.error('エラーレスポンス送信失敗:', followUpError);
        }
    }
});

// エラーハンドリング
client.on('error', error => {
    console.error('Discord.js エラー:', error);
});

process.on('unhandledRejection', error => {
    console.error('未処理のPromise拒否:', error);
});

// テスト用メッセージハンドラー（main.jsの client.login() の前に追加）
client.on('messageCreate', async message => {
    // Bot自身のメッセージは無視
    if (message.author.bot) return;

    // テスト用通知コマンド（開発時のみ使用）
    try {
        switch (message.content.toLowerCase()) {
            // 1. 朝の執筆準備通知
            case '!test-morning':
                console.log('🌅 朝の通知テスト実行中...');
                await require('./scheduler').sendMorningMotivation?.(client) || 
                      await testMorningMotivation(client);
                break;

            // 2. 夜の進捗確認通知
            case '!test-evening':
                console.log('🌙 夜の通知テスト実行中...');
                await require('./scheduler').sendDailyReminder?.(client) || 
                      await testDailyReminder(client);
                break;

            // 3. 締切アラート
            case '!test-deadline':
                console.log('🚨 締切アラートテスト実行中...');
                await require('./scheduler').sendDeadlineAlerts?.(client) || 
                      await testDeadlineAlerts(client);
                break;

            // 4. 週間目標設定
            case '!test-weekly-goal':
                console.log('🌟 週間目標設定テスト実行中...');
                await require('./scheduler').sendWeeklyGoalSetting?.(client) || 
                      await testWeeklyGoalSetting(client);
                break;

            // 5. 週間振り返り
            case '!test-weekly-review':
                console.log('🎉 週間振り返りテスト実行中...');
                await require('./scheduler').sendWeeklyReflection?.(client) || 
                      await testWeeklyReflection(client);
                break;

            // 6. 月間目標設定
            case '!test-monthly':
                console.log('🗓️ 月間目標設定テスト実行中...');
                await require('./scheduler').sendMonthlyGoalSetting?.(client) || 
                      await testMonthlyGoalSetting(client);
                break;

            // 7. 連続記録達成通知
            case '!test-streak':
                console.log('🔥 連続記録テスト実行中...');
                await testStreakAchievement(client);
                break;

            // 8. 目標達成通知
            case '!test-goal':
                console.log('🎉 目標達成テスト実行中...');
                await testGoalAchievement(client);
                break;

            // 新機能テストコマンド
            case '!test-progress-history':
                console.log('📊 進捗履歴テスト実行中...');
                try {
                    // テスト用の模擬インタラクション作成
                    const mockInteraction = {
                        options: {
                            getInteger: (name) => {
                                if (name === 'id') return 1; // テスト用作品ID
                                if (name === '表示件数') return 5;
                                return null;
                            },
                            getString: (name) => {
                                if (name === '期間') return '今月';
                                return null;
                            }
                        },
                        deferReply: () => Promise.resolve(),
                        editReply: (content) => {
                            console.log('進捗履歴テスト結果:', content);
                            return Promise.resolve();
                        }
                    };
                    
                    const { handleProgressHistory } = require('./handlers/work');
                    await handleProgressHistory(mockInteraction);
                    await message.reply('✅ 進捗履歴テスト完了');
                } catch (error) {
                    console.error('進捗履歴テストエラー:', error);
                    await message.reply(`❌ 進捗履歴テストエラー: ${error.message}`);
                }
                break;

            case '!test-time-record':
                console.log('⏱️ 時間記録テスト実行中...');
                try {
                    const mockInteraction = {
                        options: {
                            getInteger: (name) => {
                                if (name === 'id') return 1;
                                if (name === '時間') return 30;
                                return null;
                            },
                            getString: (name) => {
                                if (name === '作業内容') return 'テスト作業';
                                return null;
                            }
                        },
                        deferReply: () => Promise.resolve(),
                        editReply: (content) => {
                            console.log('時間記録テスト結果:', content);
                            return Promise.resolve();
                        }
                    };
                    
                    const { handleTimeRecord } = require('./handlers/work');
                    await handleTimeRecord(mockInteraction);
                    await message.reply('✅ 時間記録テスト完了');
                } catch (error) {
                    console.error('時間記録テストエラー:', error);
                    await message.reply(`❌ 時間記録テストエラー: ${error.message}`);
                }
                break;

            case '!test-progress-graph':
                console.log('📈 進捗グラフテスト実行中...');
                try {
                    const mockInteraction = {
                        options: {
                            getInteger: (name) => name === 'id' ? 1 : null,
                            getString: (name) => name === '期間' ? '今月' : null
                        },
                        deferReply: () => Promise.resolve(),
                        editReply: (content) => {
                            console.log('進捗グラフテスト結果:', content);
                            return Promise.resolve();
                        }
                    };
                    
                    const { handleProgressGraph } = require('./handlers/work');
                    await handleProgressGraph(mockInteraction);
                    await message.reply('✅ 進捗グラフテスト完了');
                } catch (error) {
                    console.error('進捗グラフテストエラー:', error);
                    await message.reply(`❌ 進捗グラフテストエラー: ${error.message}`);
                }
                break;

            case '!test-new-features':
                console.log('🚀 新機能一括テスト実行中...');
                await message.reply('新機能テストを開始します。順次実行されます...');
                
                await new Promise(resolve => setTimeout(resolve, 1000));
                
                // 1. 進捗履歴テスト
                try {
                    const mockInteraction1 = {
                        options: {
                            getInteger: (name) => name === 'id' ? 1 : null,
                            getString: (name) => name === '期間' ? '全期間' : null
                        },
                        deferReply: () => Promise.resolve(),
                        editReply: () => Promise.resolve()
                    };
                    const { handleProgressHistory } = require('./handlers/work');
                    await handleProgressHistory(mockInteraction1);
                    console.log('✅ 進捗履歴テスト完了');
                } catch (error) {
                    console.error('❌ 進捗履歴テストエラー:', error.message);
                }

                await new Promise(resolve => setTimeout(resolve, 2000));

                // 2. 進捗グラフテスト
                try {
                    const mockInteraction2 = {
                        options: {
                            getInteger: (name) => name === 'id' ? 1 : null,
                            getString: (name) => name === '期間' ? '今月' : null
                        },
                        deferReply: () => Promise.resolve(),
                        editReply: () => Promise.resolve()
                    };
                    const { handleProgressGraph } = require('./handlers/work');
                    await handleProgressGraph(mockInteraction2);
                    console.log('✅ 進捗グラフテスト完了');
                } catch (error) {
                    console.error('❌ 進捗グラフテストエラー:', error.message);
                }

                await new Promise(resolve => setTimeout(resolve, 2000));

                // 3. 時間統計テスト
                try {
                    const mockInteraction3 = {
                        options: {
                            getInteger: (name) => name === 'id' ? 1 : null,
                            getString: (name) => name === '期間' ? '今月' : null
                        },
                        deferReply: () => Promise.resolve(),
                        editReply: () => Promise.resolve()
                    };
                    const { handleTimeStatistics } = require('./handlers/work');
                    await handleTimeStatistics(mockInteraction3);
                    console.log('✅ 時間統計テスト完了');
                } catch (error) {
                    console.error('❌ 時間統計テストエラー:', error.message);
                }

                await message.reply('✅ 新機能一括テスト完了！');
                break;

                case '!debug-sheet':
    console.log('🔍 シート構造デバッグ開始...');
    try {
        const { getAllWorks } = require('./utils/database');
        const { google } = require('googleapis');
        
        // Google Sheets設定
        const auth = new google.auth.GoogleAuth({
            credentials: {
                client_email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
                private_key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
            },
            scopes: ['https://www.googleapis.com/auth/spreadsheets'],
        });
        const sheets = google.sheets({ version: 'v4', auth });
        
        const allWorks = await getAllWorks();
        const targetWork = allWorks.find(work => work.title.includes('ヒト×ヒト'));
        
        if (targetWork) {
            console.log(`対象作品: ${targetWork.title} (ID: ${targetWork.id}, ステータス: ${targetWork.status})`);
            
            // シート構造を詳細確認
            const response = await sheets.spreadsheets.values.get({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: `'${targetWork.title}'!A:G`,
            });
            
            const rows = response.data.values || [];
            console.log(`総行数: ${rows.length}`);
            
            rows.forEach((row, index) => {
                console.log(`行${index + 1}: [${row.join(' | ')}]`);
            });
            
            // 作品管理シートも確認
            const workResponse = await sheets.spreadsheets.values.get({
                spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
                range: '作品管理!A:K',
            });
            
            const workRows = workResponse.data.values || [];
            const workRow = workRows.find(row => parseInt(row[0]) === targetWork.id);
            if (workRow) {
                console.log(`作品管理行: [${workRow.join(' | ')}]`);
            }
            
            await message.reply('✅ シート構造をコンソールで確認してください');
        } else {
            await message.reply('❌ 対象作品が見つかりません');
        }
    } catch (error) {
        console.error('シート構造確認エラー:', error);
        await message.reply(`❌ エラー: ${error.message}`);
    }
    break;

            // テストヘルプ更新
            case '!test-help':
                const newHelpMessage = `
📋 **通知テストコマンド一覧**

**既存機能:**
\`!test-morning\` - 🌅 朝の執筆準備通知
\`!test-evening\` - 🌙 夜の進捗確認通知  
\`!test-deadline\` - 🚨 締切アラート
\`!test-weekly-goal\` - 🌟 週間目標設定
\`!test-weekly-review\` - 🎉 週間振り返り
\`!test-monthly\` - 🗓️ 月間目標設定
\`!test-streak\` - 🔥 連続記録達成通知
\`!test-goal\` - 🎉 目標達成通知
\`!test-all\` - 🚀 全通知一括テスト

**新機能テスト:**
\`!test-progress-history\` - 📊 進捗履歴表示テスト
\`!test-time-record\` - ⏱️ 時間記録テスト
\`!test-progress-graph\` - 📈 進捗グラフテスト
\`!test-new-features\` - 🚀 新機能一括テスト

\`!test-help\` - この一覧を表示
                `;
                await message.reply(newHelpMessage);
                break;
 
            // 9. 全通知一括テスト
            case '!test-all':
                console.log('🚀 全通知テスト実行中...');
                await message.reply('全通知テストを開始します。順次送信されます...');
                
                await new Promise(resolve => setTimeout(resolve, 1000));
                await testMorningMotivation(client);
                
                await new Promise(resolve => setTimeout(resolve, 2000));
                await testDailyReminder(client);
                
                await new Promise(resolve => setTimeout(resolve, 2000));
                await testDeadlineAlerts(client);
                
                await new Promise(resolve => setTimeout(resolve, 2000));
                await testWeeklyGoalSetting(client);
                
                await new Promise(resolve => setTimeout(resolve, 2000));
                await testWeeklyReflection(client);
                
                await new Promise(resolve => setTimeout(resolve, 2000));
                await testMonthlyGoalSetting(client);
                
                await new Promise(resolve => setTimeout(resolve, 2000));
                await testStreakAchievement(client);
                
                await new Promise(resolve => setTimeout(resolve, 2000));
                await testGoalAchievement(client);
                
                await message.reply('✅ 全通知テスト完了！');
                break;

            // 10. テストヘルプ
            case '!test-help':
                const helpMessage = `
📋 **通知テストコマンド一覧**

\`!test-morning\` - 🌅 朝の執筆準備通知
\`!test-evening\` - 🌙 夜の進捗確認通知  
\`!test-deadline\` - 🚨 締切アラート
\`!test-weekly-goal\` - 🌟 週間目標設定
\`!test-weekly-review\` - 🎉 週間振り返り
\`!test-monthly\` - 🗓️ 月間目標設定
\`!test-streak\` - 🔥 連続記録達成通知
\`!test-goal\` - 🎉 目標達成通知
\`!test-all\` - 🚀 全通知一括テスト

\`!test-help\` - この一覧を表示
                `;
                await message.reply(helpMessage);
                break;
        }
    } catch (error) {
        console.error('テストコマンドエラー:', error);
        await message.reply(`❌ テスト実行中にエラーが発生しました: ${error.message}`);
    }
});

// テスト用通知関数群（実際のデータを使用）
const { google } = require('googleapis');

// Google Sheets設定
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

// 実際のデータを取得する関数
async function getActiveWorksForTest() {
    try {
        const sheets = getSheets();
        const response = await sheets.spreadsheets.values.get({
            spreadsheetId: process.env.GOOGLE_SPREADSHEET_ID,
            range: '作品管理!A:K',
        });

        const rows = response.data.values;
        if (!rows || rows.length <= 1) return [];

        const activeWorks = [];
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            if (row[9] === '着手中') {
                const moment = require('moment');
                const deadline = moment(row[2], 'YYYY-MM-DD');
                const daysLeft = deadline.diff(moment(), 'days');
                const targetChars = parseInt(row[5]) || 0;
                const totalChars = parseInt(row[10]) || 0;
                const progress = targetChars > 0 ? Math.round((totalChars / targetChars) * 100) : 0;

                activeWorks.push({
                    id: row[0],
                    title: row[1],
                    deadline: row[2],
                    daysLeft: daysLeft,
                    progress: progress,
                    targetChars: targetChars,
                    totalChars: totalChars,
                    remainingChars: Math.max(0, targetChars - totalChars)
                });
            }
        }
        return activeWorks;
    } catch (error) {
        console.error('実際のデータ取得エラー:', error);
        return [];
    }
}

async function testMorningMotivation(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) {
        console.error('チャンネルが見つかりません');
        return;
    }

    const { EmbedBuilder } = require('discord.js');
    const activeWorks = await getActiveWorksForTest();
    const tips = getMorningTips();
    
    const embed = new EmbedBuilder()
        .setColor(0xff9500)
        .setTitle('🌅 【テスト】おはようございます！今日も執筆頑張りましょう！')
        .setTimestamp();

    if (activeWorks.length > 0) {
        let workList = '';
        activeWorks.forEach(work => {
            const urgencyEmoji = work.daysLeft <= 3 ? '🚨' : work.daysLeft <= 7 ? '⚠️' : '✍️';
            workList += `${urgencyEmoji} **${work.title}** (締切まで${work.daysLeft}日) - 進捗率: ${work.progress}%\n`;
        });

        embed.addFields(
            { name: '📋 今日の予定作品', value: workList, inline: false },
            { name: '🎯 今日の目標', value: '継続は力なり！少しずつでも前進しましょう', inline: false }
        );
    } else {
        embed.setDescription('現在進行中の作品はありません。\n新しい作品の登録から始めませんか？\n\n`/作品登録` コマンドで作品を登録してください。');
    }

    embed.addFields({ name: '💡 今日のコツ', value: tips, inline: false });

    await channel.send({ embeds: [embed] });
}

async function testDailyReminder(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    const { EmbedBuilder } = require('discord.js');
    const activeWorks = await getActiveWorksForTest();

    if (activeWorks.length > 0) {
        const embed = new EmbedBuilder()
            .setColor(0x00ff00)
            .setTitle('🌙 【テスト】今日の執筆はいかがでしたか？')
            .setDescription('進捗報告をお待ちしています！\n`/進捗報告`コマンドで今日の成果を記録してくださいね。')
            .setTimestamp();

        activeWorks.forEach(work => {
            embed.addFields({
                name: work.title,
                value: `締切まで${work.daysLeft}日 | 進捗率: ${work.progress}%`,
                inline: true
            });
        });

        await channel.send({ embeds: [embed] });
    } else {
        const embed = new EmbedBuilder()
            .setColor(0x888888)
            .setTitle('🌙 【テスト】今日の執筆はいかがでしたか？')
            .setDescription('現在進行中の作品はありません。\n\n`/作品登録` で新しい作品を登録し、\n`/ステータス変更` で「着手中」にしてから\n進捗報告をしてみてください！')
            .setTimestamp();

        await channel.send({ embeds: [embed] });
    }
}

async function testDeadlineAlerts(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    const { EmbedBuilder } = require('discord.js');
    const activeWorks = await getActiveWorksForTest();
    const urgentWorks = activeWorks.filter(work => work.daysLeft <= 3);

    if (urgentWorks.length === 0) {
        const embed = new EmbedBuilder()
            .setColor(0x00aa00)
            .setTitle('✅ 【テスト】締切アラート')
            .setDescription('現在、緊急の締切はありません。\n\n3日以内に締切を迎える作品がある場合にアラートが送信されます。')
            .setTimestamp();
        
        await channel.send({ embeds: [embed] });
        return;
    }

    for (const work of urgentWorks) {
        let alertColor = 0xff0000;
        let alertTitle = '';
        let alertDescription = '';
        const requiredDailyChars = work.daysLeft > 0 ? Math.ceil(work.remainingChars / work.daysLeft) : work.remainingChars;

        if (work.daysLeft === 0) {
            alertTitle = '🚨 【テスト】今日が締切です！';
            alertDescription = `**${work.title}** の締切は今日です！\n現在の進捗: ${work.progress}%`;
            alertColor = 0xff0000;
        } else if (work.daysLeft === 1) {
            alertTitle = '⚠️ 【テスト】明日が締切です！';
            alertDescription = `**${work.title}** の締切は明日です！\n現在の進捗: ${work.progress}%`;
            alertColor = 0xff6600;
        } else if (work.daysLeft <= 3) {
            alertTitle = `📅 【テスト】締切まであと${work.daysLeft}日です`;
            alertDescription = `**${work.title}** の締切が近づいています\n現在の進捗: ${work.progress}%`;
            alertColor = 0xffaa00;
        }

        const embed = new EmbedBuilder()
            .setColor(alertColor)
            .setTitle(alertTitle)
            .setDescription(alertDescription)
            .addFields(
                { name: '現在字数', value: `${work.totalChars.toLocaleString()}字`, inline: true },
                { name: '目標字数', value: `${work.targetChars.toLocaleString()}字`, inline: true },
                { name: '残り字数', value: `${work.remainingChars.toLocaleString()}字`, inline: true },
                { name: '必要ペース', value: work.daysLeft > 0 ? `${requiredDailyChars}字/日` : '即完成必要', inline: true }
            )
            .setTimestamp();

        if (work.progress >= 90) {
            embed.addFields({ name: '🎉 応援メッセージ', value: 'もうすぐ完成ですね！最後まで頑張って！', inline: false });
        } else if (work.progress >= 50) {
            embed.addFields({ name: '💪 応援メッセージ', value: '半分を超えています！この調子で頑張りましょう！', inline: false });
        } else {
            embed.addFields({ name: '🔥 応援メッセージ', value: 'まだ時間はあります！集中して取り組みましょう！', inline: false });
        }

        await channel.send({ embeds: [embed] });
    }
}

async function testWeeklyGoalSetting(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    try {
        // 実際の統計データを取得してテスト
        const { calculatePeriodStatistics } = require('./utils/statistics');
        const moment = require('moment');
        
        const lastWeekStats = await calculatePeriodStatistics(
            moment().subtract(1, 'week').startOf('week'),
            moment().subtract(1, 'week').endOf('week')
        );

        const suggestedGoal = Math.max(lastWeekStats.totalChars * 1.1, 1000);

        const { EmbedBuilder } = require('discord.js');
        const embed = new EmbedBuilder()
            .setColor(0x00aa55)
            .setTitle('🌟 【テスト】新しい週の始まりです！')
            .addFields(
                { name: '📊 先週の実績', value: `✍️ 執筆日数: ${lastWeekStats.writingDays}日\n📝 総字数: ${lastWeekStats.totalChars.toLocaleString()}字\n📈 平均: ${lastWeekStats.averageChars}字/日`, inline: false },
                { name: '🎯 今週の目標提案', value: `• 毎日少しずつでも執筆する\n• 今週は${Math.round(suggestedGoal).toLocaleString()}字を目指してみませんか？\n• 新しい執筆技法を1つ試してみる`, inline: false },
                { name: '💪 励ましメッセージ', value: '継続は力なり！小さな積み重ねが大きな成果につながります！', inline: false }
            )
            .setTimestamp();

        await channel.send({ embeds: [embed] });
    } catch (error) {
        console.error('週間目標設定テストエラー:', error);
        // フォールバック
        await testWeeklyGoalSettingFallback(client);
    }
}

async function testWeeklyGoalSettingFallback(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    const { EmbedBuilder } = require('discord.js');
    
    const embed = new EmbedBuilder()
        .setColor(0x00aa55)
        .setTitle('🌟 【テスト】新しい週の始まりです！')
        .addFields(
            { name: '📊 先週の実績', value: '✍️ 執筆日数: データ取得中...\n📝 総字数: まだ進捗データがありません\n📈 平均: -字/日', inline: false },
            { name: '🎯 今週の目標提案', value: '• 毎日少しずつでも執筆する\n• まずは1,000字を目指してみませんか？\n• `/進捗報告` で記録を始めましょう', inline: false },
            { name: '💪 励ましメッセージ', value: '新しい執筆習慣の始まりです！継続は力なり！', inline: false }
        )
        .setTimestamp();

    await channel.send({ embeds: [embed] });
}

// 同様にWeeklyReflectionとMonthlyGoalSettingも修正
async function testWeeklyReflection(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    try {
        const { calculatePeriodStatistics } = require('./utils/statistics');
        const moment = require('moment');
        
        const thisWeekStats = await calculatePeriodStatistics(
            moment().startOf('week'),
            moment().endOf('week')
        );

        let reflectionMessage = '';
        if (thisWeekStats.writingDays >= 6) {
            reflectionMessage = '🌟 素晴らしい！ほぼ毎日執筆されました！完璧な週でした！';
        } else if (thisWeekStats.writingDays >= 4) {
            reflectionMessage = '👍 良いペースで執筆されていますね！安定した執筆習慣です！';
        } else if (thisWeekStats.writingDays >= 2) {
            reflectionMessage = '📝 継続して執筆されています！来週はもう少し増やしてみませんか？';
        } else if (thisWeekStats.writingDays >= 1) {
            reflectionMessage = '✨ 執筆記録が始まりましたね！来週はより多くの日に挑戦しましょう！';
        } else {
            reflectionMessage = '💪 来週は新しいスタート！小さな目標から始めましょう！';
        }

        const { EmbedBuilder } = require('discord.js');
        const embed = new EmbedBuilder()
            .setColor(0x6a5acd)
            .setTitle('🎉 【テスト】お疲れ様でした！今週もよく頑張りました！')
            .addFields(
                { name: '📊 今週の成果', value: `✍️ 執筆日数: ${thisWeekStats.writingDays}日\n📝 総字数: ${thisWeekStats.totalChars.toLocaleString()}字\n🏆 連続執筆: ${thisWeekStats.writingStreak}日継続中\n📚 完了作品: ${thisWeekStats.completedWorks}作品`, inline: false },
                { name: '🌟 振り返り', value: reflectionMessage, inline: false },
                { name: '💝 週末のメッセージ', value: '週末はゆっくり休んで、新しいアイデアを育てる時間にしてくださいね！\n来週も一緒に頑張りましょう！', inline: false }
            )
            .setTimestamp();

        await channel.send({ embeds: [embed] });
    } catch (error) {
        console.error('週間振り返りテストエラー:', error);
        await testWeeklyReflectionFallback(client);
    }
}

async function testWeeklyReflectionFallback(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    const { EmbedBuilder } = require('discord.js');
    
    const embed = new EmbedBuilder()
        .setColor(0x6a5acd)
        .setTitle('🎉 【テスト】お疲れ様でした！今週もよく頑張りました！')
        .addFields(
            { name: '📊 今週の成果', value: '✍️ 執筆日数: データ収集中\n📝 総字数: 進捗報告を始めましょう\n🏆 連続執筆: 記録開始前\n📚 完了作品: 0作品', inline: false },
            { name: '🌟 振り返り', value: '💪 執筆習慣を築く最初の一歩！来週から記録を始めましょう！', inline: false },
            { name: '💝 週末のメッセージ', value: '週末はゆっくり休んで、新しいアイデアを育てる時間にしてくださいね！\n来週も一緒に頑張りましょう！', inline: false }
        )
        .setTimestamp();

    await channel.send({ embeds: [embed] });
}

async function testMonthlyGoalSetting(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    try {
        const { calculatePeriodStatistics } = require('./utils/statistics');
        const moment = require('moment');
        
        const lastMonthStats = await calculatePeriodStatistics(
            moment().subtract(1, 'month').startOf('month'),
            moment().subtract(1, 'month').endOf('month')
        );

        const monthName = moment().format('YYYY年MM月');
        const suggestedMonthlyGoal = Math.max(lastMonthStats.totalChars * 1.2, 5000);

        const { EmbedBuilder } = require('discord.js');
        const embed = new EmbedBuilder()
            .setColor(0x1e90ff)
            .setTitle(`🗓️ 【テスト】${monthName}の始まりです！`)
            .addFields(
                { name: '📊 先月の実績', value: `✍️ 総執筆字数: ${lastMonthStats.totalChars.toLocaleString()}字\n📚 完了作品: ${lastMonthStats.completedWorks}作品\n🔥 最長連続: ${lastMonthStats.writingStreak}日\n📈 平均字数: ${lastMonthStats.averageChars}字/日`, inline: false },
                { name: '🎯 今月の目標提案', value: `• 月間${Math.round(suggestedMonthlyGoal).toLocaleString()}字を目指す\n• 短編作品を1作品完成させる\n• 新しいジャンルに挑戦してみる\n• 毎日執筆チャレンジ`, inline: false },
                { name: '🌟 新月のメッセージ', value: '新しい月は新しい可能性の始まりです！\n今月はどんな素晴らしい物語が生まれるでしょうか？', inline: false }
            )
            .setTimestamp();

        await channel.send({ embeds: [embed] });
    } catch (error) {
        console.error('月間目標設定テストエラー:', error);
        await testMonthlyGoalSettingFallback(client);
    }
}

async function testMonthlyGoalSettingFallback(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    const { EmbedBuilder } = require('discord.js');
    const moment = require('moment');
    
    const embed = new EmbedBuilder()
        .setColor(0x1e90ff)
        .setTitle(`🗓️ 【テスト】${moment().format('YYYY年MM月')}の始まりです！`)
        .addFields(
            { name: '📊 先月の実績', value: '✍️ 総執筆字数: データ蓄積中\n📚 完了作品: 記録開始前\n🔥 最長連続: これから始まります\n📈 平均字数: まだ算出されません', inline: false },
            { name: '🎯 今月の目標提案', value: '• 月間5,000字を目指す\n• 短編作品を1作品完成させる\n• 毎日少しずつでも執筆する\n• 執筆習慣を身につける', inline: false },
            { name: '🌟 新月のメッセージ', value: '新しい月は新しい可能性の始まりです！\n今月から素晴らしい執筆習慣を始めましょう！', inline: false }
        )
        .setTimestamp();

    await channel.send({ embeds: [embed] });
}

// 朝のコツ用関数
function getMorningTips() {
    const tips = [
        '書き始める前に、前回どこまで書いたかを軽く読み返してみましょう',
        '今日の目標を具体的に決めてから執筆を始めると集中できます',
        '詰まったときは、キャラクターの気持ちを考えてみましょう',
        '短時間でも毎日続けることが、大きな成果につながります',
        '完璧を求めすぎず、まずは書き切ることを重視しましょう',
        '執筆前に5分間の瞑想や深呼吸で心を整えてみませんか',
        '今日はどのシーンを書くか、事前に決めておくとスムーズです',
        'プロットに悩んだら、「もしも」を使って展開を考えてみましょう'
    ];
    
    return tips[Math.floor(Math.random() * tips.length)];
}

async function testStreakAchievement(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    const { EmbedBuilder } = require('discord.js');
    const embed = new EmbedBuilder()
        .setColor(0xffd700)
        .setTitle('🔥 【テスト】素晴らしい！連続執筆7日達成！')
        .setDescription('🏆 あなたの執筆が立派な習慣になっています！\n📈 この調子で続けると、さらに大きな成果が待っています！')
        .addFields(
            { name: '🌟 達成レベル', value: '📝 中級執筆者', inline: true },
            { name: '💪 継続の力', value: '毎日の小さな積み重ねが、大きな作品を生み出します！', inline: false }
        )
        .setTimestamp();

    await channel.send({ embeds: [embed] });
}

async function testGoalAchievement(client) {
    const channel = client.channels.cache.get(process.env.REMINDER_CHANNEL_ID);
    if (!channel) return;

    const { EmbedBuilder } = require('discord.js');
    const embed = new EmbedBuilder()
        .setColor(0x00ff00)
        .setTitle('🎉 【テスト】目標達成おめでとうございます！')
        .setDescription('🌟 目標字数を達成しての完成です！計画的な執筆の成果ですね！')
        .addFields(
            { name: '✅ 完成作品', value: '**テスト小説**', inline: true },
            { name: '📝 最終字数', value: '5,500字', inline: true },
            { name: '🎯 達成率', value: '110%', inline: true },
            { name: '🎊 お祝いメッセージ', value: '素晴らしい達成です！次の作品も楽しみにしています！', inline: false }
        )
        .setTimestamp();

    await channel.send({ embeds: [embed] });
}

// Bot起動
client.login(process.env.DISCORD_TOKEN);
