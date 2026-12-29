/** Sends a custom notification (bell + mobile) of one of the org's notification types. */
public with sharing class Notifier {
    public static void send(String typeName, Set<String> recipientIds, String title, String body, Id targetId) {
        List<CustomNotificationType> types = [SELECT Id FROM CustomNotificationType WHERE DeveloperName = :typeName LIMIT 1];
        if (types.isEmpty() || recipientIds.isEmpty()) {
            return;
        }
        Messaging.CustomNotification n = new Messaging.CustomNotification();
        n.setNotificationTypeId(types[0].Id);
        n.setTitle(title);
        n.setBody(body);
        n.setTargetId(targetId);
        n.send(recipientIds);
    }
}
