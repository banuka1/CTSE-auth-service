const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');
const logger = require('../config/logger');

// SQS client — points to LocalStack in dev, real AWS in production
const sqsClient = new SQSClient({
  region: process.env.AWS_REGION || 'us-east-1',
  ...(process.env.SQS_ENDPOINT && {
    endpoint: process.env.SQS_ENDPOINT, // LocalStack endpoint in dev
    credentials: {
      accessKeyId: 'test',
      secretAccessKey: 'test',
    },
  }),
});

/**
 * Publishes a USER_REGISTERED event to SQS.
 * User Service consumes this message and creates the profile.
 * If SQS is unavailable, registration still succeeds — message is lost,
 * but in production SQS is highly available so this is a non-issue.
 */
const publishUserRegistered = async ({ auth_id, email, firstName, lastName, role }) => {
  const message = {
    eventType: 'USER_REGISTERED',
    payload: { auth_id, email, firstName, lastName, role },
    timestamp: new Date().toISOString(),
  };

  try {
    const command = new SendMessageCommand({
      QueueUrl: process.env.SQS_USER_REGISTERED_QUEUE_URL,
      MessageBody: JSON.stringify(message),
      // MessageGroupId not needed for standard queues
    });

    const result = await sqsClient.send(command);
    logger.info(`Published USER_REGISTERED event to SQS. MessageId: ${result.MessageId}`);
  } catch (error) {
    // Log but never block registration
    logger.error(`Failed to publish USER_REGISTERED to SQS: ${error.message}`);
  }
};

module.exports = { publishUserRegistered };
