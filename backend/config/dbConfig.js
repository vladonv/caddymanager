require('dotenv').config(); 

const isProduction = process.env.NODE_ENV === 'production';

const dbConfig = {
  uri: process.env.MONGODB_URI || '', 
  // useNewUrlParser/useUnifiedTopology were removed in MongoDB driver 4+
  options: {},
  isProduction,
  memoryServerOptions: {
    instance: { dbName: 'caddyManagerDevDB' },
  },
};

module.exports = dbConfig;
