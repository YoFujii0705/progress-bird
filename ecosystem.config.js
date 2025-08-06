module.exports = {
  apps: [{
    name: 'novel-writing-bot',
    script: 'main.js',
    
    // 基本設定
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    
    // 環境変数
    env: {
      NODE_ENV: 'production',
      TZ: 'Asia/Tokyo'
    },
    
    // ログ設定
    log_file: './logs/combined.log',
    out_file: './logs/out.log',
    error_file: './logs/error.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    
    // 再起動設定
    restart_delay: 4000,
    max_restarts: 10,
    min_uptime: '10s',
    
    // クラスター設定（単一インスタンスなので無効）
    exec_mode: 'fork',
    
    // その他の設定
    merge_logs: true,
    time: true
  }]
};
