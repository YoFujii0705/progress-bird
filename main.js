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

// 統合されたインタラクション処理（重複を削除）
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
                        case '時間統計':
                            filteredWorks = allWorks.filter(work => work.status === '着手中');
                            break;
                        case 'ステータス変更':
                            filteredWorks = allWorks;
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

        // スラッシュコマンド処理のみ（重複削除）
        if (!interaction.isChatInputCommand()) return;

        // タイムアウト対策：処理開始前にインタラクションの有効性をチェック
        if (!interaction.isRepliable()) {
            console.log('インタラクションが既に期限切れです');
            return;
        }

        // handleInteractionを呼び出し
        await handleInteraction(interaction);

    } catch (mainError) {
        console.error('メインインタラクション処理エラー:', mainError);
        
        // エラーハンドリング改善
        try {
            // インタラクションの状態を確認してから応答
            if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
                await interaction.reply({ 
                    content: 'コマンドの実行中にエラーが発生しました。', 
                    ephemeral: true 
                });
            }
        } catch (errorReplyError) {
            console.error('エラーレスポンス送信失敗:', errorReplyError);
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

// テスト用メッセージハンドラー（既存のテストコマンド部分は省略）
client.on('messageCreate', async message => {
    if (message.author.bot) return;
    
    // テストコマンドの処理（既存コード）
    // ... 省略（既存のテストコード部分）
});

// Bot起動
client.login(process.env.DISCORD_TOKEN);
